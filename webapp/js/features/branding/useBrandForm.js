// @ts-check
/**
 * useBrandForm - the draft of the Branding page over the brand the Registry has (GET /brand). Nothing is sent before
 * Save: the name and the accent colour, and the files the user chose or removed, wait here, and the preview draws them.
 * Save writes the name and colour first (the Registry refuses files before a brand exists, and refuses a write over a
 * newer version), then each file, and reads the brand again. A file that is refused stays in the draft with its error.
 */
import { computed, onScopeDispose, reactive, ref, shallowReactive, shallowRef } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { BRAND_FILE_BYTES, brandFileProblem } from '@/libs/ddb/brandApi';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import { prepareLogoFor, prepareMailLogo } from '@/libs/logoImage';
import { isAccentColor } from '@/libs/branding/accent';
import { Features } from '@/libs/features';
import { useAuthStore } from '@/stores/auth';

/** The accent colour a new brand starts with. */
export const DEFAULT_ACCENT = '#0f766e';
export const NAME_MAX = 100;
export const LOGO_IN_USE_TEXT = 'Remove your custom subdomain first. A site needs a logo.';

/** The files a user chooses, each with the member of the brand that says where it is, and the longest side it is kept at. */
export const BRAND_FILE_FIELDS = Object.freeze({
    'logo': Object.freeze({ url: 'logoUrl', maxEdge: 512 }),
    'logo-dark': Object.freeze({ url: 'logoDarkUrl', maxEdge: 512 }),
    'icon': Object.freeze({ url: 'iconUrl', maxEdge: 256 })
});

/** @typedef {keyof typeof BRAND_FILE_FIELDS} BrandFileKind */
/** @typedef {{ file: File, mail?: File, url: string } | 'remove'} FileChange */

export function useBrandForm() {
    /** What the Registry has, as it was read; null before the first read */
    const saved = shallowRef(/** @type {any} */ (null));
    const draft = reactive({ name: '', accentColor: DEFAULT_ACCENT });
    const files = shallowReactive(/** @type {Record<BrandFileKind, FileChange|null>} */ ({ 'logo': null, 'logo-dark': null, 'icon': null }));
    const loading = ref(true);
    const loadError = ref('');
    const saving = ref(false);
    const preparing = ref(/** @type {BrandFileKind|null} */ (null));
    // The brand changed since it was read: only Reload helps
    const conflict = ref(false);
    const errors = ref(/** @type {Record<string, string>} */ ({}));
    const formError = ref('');

    const savedName = computed(() => saved.value?.name ?? '');
    const savedAccent = computed(() => saved.value?.accentColor ?? DEFAULT_ACCENT);
    const fieldsDirty = computed(() => !!saved.value
        && (draft.name !== savedName.value || draft.accentColor.toLowerCase() !== savedAccent.value.toLowerCase()));
    const dirty = computed(() => fieldsDirty.value || Object.values(files).some(change => change !== null));

    /** The address of the file as the draft has it, null without one. @param {BrandFileKind} kind */
    function shownUrl(kind) {
        const change = files[kind];
        if (change) return change === 'remove' ? null : change.url;
        return saved.value?.[BRAND_FILE_FIELDS[kind].url] ?? null;
    }

    /** Takes the change of a file out of the draft. @param {BrandFileKind} kind */
    function drop(kind) {
        const change = files[kind];
        if (change && change !== 'remove') URL.revokeObjectURL(change.url);
        files[kind] = null;
    }

    const kinds = /** @type {BrandFileKind[]} */ (Object.keys(BRAND_FILE_FIELDS));
    onScopeDispose(() => kinds.forEach(drop));

    /** @param {string} field @param {string} [message] */
    function setError(field, message) {
        const next = { ...errors.value };
        if (message) next[field] = message;
        else delete next[field];
        errors.value = next;
    }

    /** The draft is what is saved. */
    function reset() {
        draft.name = savedName.value;
        draft.accentColor = savedAccent.value;
        kinds.forEach(drop);
        errors.value = {};
        formError.value = '';
    }

    async function load() {
        loading.value = true;
        loadError.value = '';
        conflict.value = false;
        try {
            saved.value = await reg.brand.get();
            reset();
        } catch (e) {
            loadError.value = formMessageOf(e, 'The brand did not load');
        } finally {
            loading.value = false;
        }
    }

    /**
     * Reads the brand again after a change outside this form (the subdomain) and keeps the draft. When somebody else
     * changed the name or the colour meanwhile and the draft has its own, the old version stays, so that Save is refused
     * rather than writing over their change.
     */
    async function refresh() {
        const next = await reg.brand.get();
        if (!fieldsDirty.value) {
            saved.value = next;
            draft.name = savedName.value;
            draft.accentColor = savedAccent.value;
        } else if (next.name === saved.value.name && next.accentColor === saved.value.accentColor) {
            saved.value = next;
        } else {
            saved.value = { ...next, name: saved.value.name, accentColor: saved.value.accentColor, version: saved.value.version };
        }
    }

    /** A chosen file is prepared at once, so that the preview shows what will be sent. @param {BrandFileKind} kind @param {File} file */
    async function choose(kind, file) {
        setError(kind);
        preparing.value = kind;
        try {
            const prepared = await prepareLogoFor(file, { maxBytes: BRAND_FILE_BYTES, maxEdge: BRAND_FILE_FIELDS[kind].maxEdge, problemOf: brandFileProblem });
            const mail = kind === 'logo' ? await prepareMailLogo(file, { maxBytes: BRAND_FILE_BYTES }) : undefined;
            drop(kind);
            files[kind] = { file: prepared.file, mail, url: URL.createObjectURL(prepared.file) };
        } catch (e) {
            setError(kind, formMessageOf(e, 'The image cannot be used'));
        } finally {
            preparing.value = null;
        }
    }

    /** @param {BrandFileKind} kind */
    function remove(kind) {
        setError(kind);
        // A file that was chosen and not yet sent: back to the saved one
        if (files[kind] && files[kind] !== 'remove') {
            drop(kind);
            return;
        }
        // A site needs a logo
        if (kind === 'logo' && saved.value?.subdomain) {
            setError(kind, LOGO_IN_USE_TEXT);
            return;
        }
        if (saved.value?.[BRAND_FILE_FIELDS[kind].url]) files[kind] = 'remove';
    }

    function validate() {
        /** @type {Record<string, string>} */
        const found = {};
        const name = draft.name.trim();
        if (!name) found.name = 'Enter a name.';
        else if (name.length > NAME_MAX) found.name = `The name has at most ${NAME_MAX} characters.`;
        if (!isAccentColor(draft.accentColor)) found.accentColor = 'Enter a colour as # and six characters, such as #0f766e.';
        // The first save makes the brand, which needs its logo; a later one may remove it, which turns the brand off
        if (!saved.value?.version && !shownUrl('logo')) found.logo = 'Choose a logo.';
        errors.value = found;
        return Object.keys(found).length === 0;
    }

    /** Sends one change of a file; the logo of the e-mails goes with the logo. @param {BrandFileKind} kind */
    async function send(kind) {
        const change = /** @type {FileChange} */ (files[kind]);
        if (change === 'remove') {
            await reg.brand.deleteFile(kind);
            if (kind === 'logo') await reg.brand.deleteFile('logo-mail');
        } else {
            await reg.brand.uploadFile(kind, change.file);
            if (change.mail) await reg.brand.uploadFile('logo-mail', change.mail);
        }
        drop(kind);
    }

    /** What the server refused of the name and the colour. @param {any} e */
    function refused(e) {
        if (e?.status === 409 && e.code === 'oldVersion') {
            conflict.value = true;
            return;
        }
        const fields = fieldErrorsOf(e, {}, ['name', 'accentColor']);
        if (Object.keys(fields).length) errors.value = fields;
        else formError.value = formMessageOf(e, 'The brand was not saved');
    }

    /** @returns {Promise<boolean>} whether everything in the draft is saved */
    async function save() {
        if (saving.value || preparing.value || conflict.value || !saved.value) return false;
        formError.value = '';
        if (!validate()) return false;
        saving.value = true;
        try {
            const name = draft.name.trim();
            const accentColor = draft.accentColor.toLowerCase();
            try {
                await reg.brand.save({ name, accentColor, version: saved.value.version });
            } catch (e) {
                refused(e);
                return false;
            }
            draft.name = name;
            draft.accentColor = accentColor;
            /** @type {Record<string, string>} */
            const failed = {};
            for (const kind of kinds) {
                if (!files[kind]) continue;
                try {
                    await send(kind);
                } catch (e) {
                    failed[kind] = formMessageOf(e, 'The file was not saved');
                }
            }
            saved.value = await reg.brand.get();
            draft.name = savedName.value;
            draft.accentColor = savedAccent.value;
            errors.value = failed;
            // On the customer's own site the header shows the brand that the features name
            if (reg.features?.value(Features.SITE)) await useAuthStore().refreshFeatures();
            return Object.keys(failed).length === 0;
        } catch (e) {
            formError.value = formMessageOf(e, 'The brand did not load after the save');
            return false;
        } finally {
            saving.value = false;
        }
    }

    return {
        saved, draft, files, loading, loadError, saving, preparing, conflict, errors, formError, dirty,
        shownUrl, choose, remove, reset, load, refresh, save
    };
}
