/**
 * useRasterCrsFlow - what the Set Coordinate System dialog of rasters does, apart from drawing it: the text of the
 * coordinate system, the one request that tells the files' coordinate systems when the dialog opens, the preview of a text,
 * the suggestions of Auto-detect, and the Apply that is allowed only for a preview of the text in the field.
 *
 * The answer of a request that a newer one or a change of the text replaced is never used (useLatestRequest). The preview
 * belongs to the text it was made for: any change of the text takes it away, and Apply with it.
 *
 *   const flow = useRasterCrsFlow({ dataset, items, submit });
 */
import { computed, ref, shallowRef, watch, onScopeDispose } from 'vue';
import { crsRequest, crsProblem } from '@/libs/cadCrs';
import { isBadRequest } from '@/libs/ddb/apiError';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { useLatestRequest } from '@/composables/useLatestRequest';
import { centerText, crsLabel, groupSuggestions, indexedCrsLabel, isUsableCrs } from '@/libs/rasterCrs';

const ALL_USABLE = 'Every selected file has a coordinate system that places it on the map, so there is nothing to detect.';
const NOTHING_FOUND = 'No coordinate system was found for these files. Enter its EPSG code in the field.';

/** @param {{ files?: { path: string }[] } | null | undefined} answer  an answer of the Registry: its files by path */
const filesByPath = answer => new Map((answer?.files || []).map(file => [file.path, file]));

/**
 * @param {object} options
 * @param {any} options.dataset
 * @param {{ entry: { path: string }, label?: string }[]} options.items  the files selected
 * @param {(paths: string[], crs: string) => Promise<any>} options.submit  starts the task; resolves when it is submitted, rejects
 *   with the Registry's refusal (a 409 of a dataset that is busy or a file that another task writes, a 429)
 */
export function useRasterCrsFlow({ dataset, items, submit }) {
    const removedPaths = ref(/** @type {string[]} */ ([]));
    const selected = computed(() => items.filter(item => !removedPaths.value.includes(item.entry.path)));
    const paths = computed(() => selected.value.map(item => item.entry.path));

    // ---- The text ---------------------------------------------------------------------------
    const text = ref('');
    // The user's own changes of the text: the answer of a request does not replace a text typed after it was asked for
    let edits = 0;
    const fieldError = ref('');
    const request = computed(() => crsRequest('system', text.value));

    function typed(value) {
        edits++;
        text.value = value;
    }

    // ---- The coordinate systems the files have now: one request when the dialog opens ---------
    const openingRun = useLatestRequest();
    /** @type {import('vue').Ref<'reading' | 'read' | 'failed'>} */
    const opening = ref('reading');
    const openingError = ref('');
    const known = shallowRef(new Map());

    async function readFiles() {
        const result = await openingRun.run(signal => dataset.previewRasterCrs(paths.value, undefined, { signal }));
        if (!result) return;
        if (result.error) {
            opening.value = 'failed';
            openingError.value = formMessageOf(result.error);
            return;
        }
        known.value = filesByPath(result.answer);
        opening.value = 'read';
        // All the files have one coordinate system with a code: the field starts with it, unless the user got there first
        const codes = new Set(selected.value.map(item => known.value.get(item.entry.path)?.current).map(crs => (isUsableCrs(crs) && crs.epsg ? crs.epsg : null)));
        const [code] = codes;
        if (codes.size === 1 && code && edits === 0 && text.value === '') text.value = `EPSG:${code}`;
    }

    // ---- The preview ------------------------------------------------------------------------
    const previewRun = useLatestRequest();
    const previewing = ref(false);
    /** @type {import('vue').ShallowRef<{ crs: string, files: Map<string, any> } | null>} */
    const preview = shallowRef(null);
    const previewError = ref('');

    // Any change of the text takes the preview away: the one on show is for the text it was asked for
    watch(text, () => {
        previewRun.cancel();
        previewing.value = false;
        preview.value = null;
        previewError.value = '';
        fieldError.value = '';
    }, { flush: 'sync' });

    /** Asks where the files would be with the text of the field. A text with nothing in it asks for nothing. */
    async function runPreview() {
        const problem = crsProblem(request.value);
        if (problem) {
            fieldError.value = problem;
            return;
        }
        const crs = request.value;
        previewing.value = true;
        previewError.value = '';
        fieldError.value = '';
        const result = await previewRun.run(signal => dataset.previewRasterCrs(paths.value, crs, { signal }));
        if (!result) return;
        previewing.value = false;
        if (result.error) {
            // A refusal of the text belongs at the field; anything else (a dataset that is busy, a limit) is the dialog's
            if (isBadRequest(result.error)) fieldError.value = formMessageOf(result.error);
            else previewError.value = formMessageOf(result.error);
            return;
        }
        preview.value = { crs, files: filesByPath(result.answer) };
    }

    // ---- Auto-detect ------------------------------------------------------------------------
    const detectRun = useLatestRequest();
    const detecting = ref(false);
    const detectError = ref('');
    const detectNote = ref('');
    const suggestions = shallowRef(/** @type {import('@/libs/rasterCrs').SuggestionGroup[]} */ ([]));

    // Nothing to detect when each file has a coordinate system that places it (the answer of the opening says it)
    const detectBlocked = computed(() =>
        opening.value === 'read' && selected.value.length > 0 && selected.value.every(item => isUsableCrs(known.value.get(item.entry.path)?.current)) ? ALL_USABLE : '');

    async function detect() {
        if (detecting.value || detectBlocked.value) return;
        const editsAtClick = edits;
        detecting.value = true;
        detectError.value = '';
        detectNote.value = '';
        const result = await detectRun.run(signal => dataset.suggestRasterCrs(paths.value, { signal }));
        if (!result) return;
        detecting.value = false;
        if (result.error) {
            detectError.value = formMessageOf(result.error);
            return;
        }
        suggestions.value = groupSuggestions(result.answer.files);
        if (!suggestions.value.length) {
            detectNote.value = NOTHING_FOUND;
            return;
        }
        // One suggestion for all that have one: it goes in the field and is previewed, if the user has not typed since the click
        if (suggestions.value.length === 1 && edits === editsAtClick) {
            text.value = suggestions.value[0].crs;
            await runPreview();
        }
    }

    // The suggestion that is the text of the field, and the selected files it was not suggested for
    const chosen = computed(() => suggestions.value.find(group => group.crs === request.value) ?? null);
    const lacking = computed(() => (chosen.value ? selected.value.filter(item => !chosen.value?.paths.includes(item.entry.path)) : []));
    const confirmedLacking = ref(false);
    watch(() => chosen.value?.crs, () => { confirmedLacking.value = false; });

    function chooseSuggestion(group) {
        text.value = group.crs;
    }

    function removeFromSelection(toRemove) {
        removedPaths.value = [...removedPaths.value, ...toRemove.map(item => item.entry.path)];
    }

    // ---- What the dialog shows ----------------------------------------------------------------
    const rows = computed(() => selected.value.map(item => {
        const path = item.entry.path;
        const base = known.value.get(path);
        const previewed = preview.value?.files.get(path) ?? null;
        const answered = previewed ?? base ?? null;
        /** @type {{ kind: 'reading' | 'excluded' | 'placed' | 'waiting', text: string }} */
        let state;
        if (!answered) {
            state = opening.value === 'reading' ? { kind: 'reading', text: 'Reading the file...' } : { kind: 'waiting', text: 'Not previewed yet' };
        } else if (!answered.placeable) {
            state = { kind: 'excluded', text: `Left out: ${answered.reason || 'the file cannot be placed on the map'}` };
        } else if (previewed) {
            state = { kind: 'placed', text: `Will be placed with its center at ${centerText(previewed.center)} (latitude, longitude)` };
        } else {
            state = { kind: 'waiting', text: 'Not previewed yet' };
        }
        return {
            path,
            label: item.label || path.split('/').pop(),
            current: base ? crsLabel(base.current) : (opening.value === 'failed' ? indexedCrsLabel(item.entry) : ''),
            state,
            warnings: (previewed?.warnings || []).map(warning => warning.message)
        };
    }));

    /** The paths of the files that the task would change: those the preview places */
    const placeablePaths = computed(() => (preview.value ? paths.value.filter(path => preview.value?.files.get(path)?.placeable) : []));
    const leftOutCount = computed(() => (preview.value ? paths.value.length - placeablePaths.value.length : 0));
    /** The outlines the map draws */
    const footprints = computed(() => placeablePaths.value
        .map(path => ({ path, ring: preview.value?.files.get(path)?.footprint, center: preview.value?.files.get(path)?.center }))
        .filter(shape => Array.isArray(shape.ring) && shape.ring.length > 2));

    // ---- Apply ------------------------------------------------------------------------------
    const submitting = ref(false);
    const applyError = ref('');
    const needsConfirmation = computed(() => lacking.value.length > 0 && !confirmedLacking.value);
    const canApply = computed(() => !!preview.value && preview.value.crs === request.value && !previewing.value &&
        placeablePaths.value.length > 0 && !needsConfirmation.value && !submitting.value);

    /** Starts the task for the files the preview places. @returns {Promise<boolean>} whether it was submitted */
    async function apply() {
        if (!canApply.value || !preview.value) return false;
        submitting.value = true;
        applyError.value = '';
        try {
            await submit(placeablePaths.value, preview.value.crs);
            return true;
        } catch (e) {
            applyError.value = formMessageOf(e);
            return false;
        } finally {
            submitting.value = false;
        }
    }

    onScopeDispose(() => {
        openingRun.cancel();
        previewRun.cancel();
        detectRun.cancel();
    });

    readFiles();

    return {
        text, typed, fieldError, selected, rows, opening, openingError,
        preview, previewing, previewError, runPreview,
        detecting, detectError, detectNote, detectBlocked, detect, suggestions, chosen, chooseSuggestion,
        lacking, confirmedLacking, removeFromSelection,
        placeablePaths, leftOutCount, footprints,
        submitting, applyError, canApply, apply
    };
}
