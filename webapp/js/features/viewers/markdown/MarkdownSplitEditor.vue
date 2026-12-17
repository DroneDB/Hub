<template>
    <div class="md-split-editor">
        <div class="md-split-toolbar" role="toolbar" aria-label="Markdown editor">
            <SelectButton v-model="mode" :options="modeOptions" option-label="label" option-value="value"
                          :allow-empty="false" size="small" class="md-mode" aria-label="Show">
                <template #option="{ option }">
                    <i :class="option.icon" aria-hidden="true" />
                    <span class="md-mode-label">{{ option.label }}</span>
                </template>
            </SelectButton>
            <slot name="actions" />
        </div>
        <HubPanel class="md-split-panes" split="vertical" amount="50%" storage-key="markdownEditor" :show="paneShown">
            <template #first>
                <div ref="sourceEl" class="md-source" />
            </template>
            <template #second>
                <div ref="resultEl" class="md-result" tabindex="0" aria-label="Preview">
                    <!-- eslint-disable-next-line vue/no-v-html -- sanitised by renderMarkdown -->
                    <div ref="contentEl" class="md-content" v-html="html" />
                </div>
            </template>
        </HubPanel>
    </div>
</template>

<script setup>
/**
 * MarkdownSplitEditor - edits a Markdown file: its source (CodeMirror, libs/codeEditor.js), its
 * result (renderMarkdown), or both side by side (HubPanel; the width of the source is kept on the
 * device). Side by side, the two scroll together: the block of the result rendered from the line at
 * the top of the source is at the top of the result (libs/markdownScrollSync.js).
 *
 * What it shows is kept on the device (PREF.MARKDOWN_EDITOR_MODE, side by side until chosen).
 * Below `sm` the two do not fit side by side: the source or the result, and side by side shows
 * as the source.
 *
 *   <MarkdownSplitEditor v-model="text" :path="entry.path" :resolve-url="datasetFileUrls(dataset, entry.path)">
 *       <template #actions><Button label="Save" /></template>
 *   </MarkdownSplitEditor>
 *
 * The source keeps its undo history while it is hidden. The keys of the page around it (Save,
 * Cancel) stay the page's. The result follows the typing at once; in a long file, whose render is
 * slow, it waits for a pause in the typing.
 */
import { ref, shallowRef, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import SelectButton from 'primevue/selectbutton';
import { EditorView } from '@codemirror/view';
import HubPanel from '@/features/dataset/HubPanel.vue';
import { usePreference } from '@/composables/usePreference';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { PREF } from '@/libs/preferences';
import { renderMarkdown } from '@/libs/markdown';
import { createCodeEditor, setEditorReadonly, setEditorText } from '@/libs/codeEditor';
import {
    anchorsOf, resultTopForLine, lineForResultTop, editorTopLine, editorTopForLine, linkScroll
} from '@/libs/markdownScrollSync';

defineOptions({ name: 'MarkdownSplitEditor' });

const text = defineModel({ type: String, required: true });
const props = defineProps({
    /** The path of the file: its syntax in the source */
    path: { type: String, default: 'file.md' },
    /** The address an image or a link of the text loads (renderMarkdown resolveUrl) */
    resolveUrl: { type: /** @type {import('vue').PropType<(url: string, kind: 'image' | 'link') => string | null>} */ (Function), default: undefined },
    readonly: { type: Boolean, default: false },
    /** Put the caret in the source once it is there */
    focusSource: { type: Boolean, default: false }
});

/** What the editor shows: the source, both side by side, the result */
const MODES = Object.freeze([
    { value: 'source', label: 'Markdown', icon: 'fa-solid fa-code' },
    { value: 'split', label: 'Split', icon: 'fa-solid fa-table-columns' },
    { value: 'preview', label: 'Preview', icon: 'fa-solid fa-eye' }
]);
const MODE_VALUES = MODES.map(m => m.value);

const stored = usePreference(PREF.MARKDOWN_EDITOR_MODE, 'split');
const narrow = useStackedLayout();
const modeOptions = computed(() => MODES.filter(m => !narrow.value || m.value !== 'split'));
const mode = computed({
    get: () => {
        const m = MODE_VALUES.includes(stored.value) ? stored.value : 'split';
        return narrow.value && m === 'split' ? 'source' : m;
    },
    set: m => { stored.value = m; }
});
const paneShown = computed(() => ({ source: 'first', preview: 'second' })[mode.value] ?? 'both');
const split = computed(() => mode.value === 'split');

// ---- The result ----------------------------------------------------------------------

/** A render that takes longer than this (ms) waits for a pause in the typing */
const FAST_RENDER_MS = 12;
/** The pause (ms) a slow render waits for: three times its own time, within these bounds */
const PAUSE_MS = Object.freeze({ min: 150, max: 750 });

// The text the result shows: the typed text at once while a render is fast; once a render is slow
// (a long file), when the typing pauses, so the keys never wait for the result
const shownText = ref(text.value);
/** How long the last render took, in ms */
let renderMs = 0;
let renderTimer = null;
const showTyped = () => {
    clearTimeout(renderTimer);
    renderTimer = null;
    shownText.value = text.value;
};
watch(text, () => {
    clearTimeout(renderTimer);
    if (renderMs <= FAST_RENDER_MS) showTyped();
    else renderTimer = setTimeout(showTyped, Math.min(Math.max(renderMs * 3, PAUSE_MS.min), PAUSE_MS.max));
});
// Shown again: the text of now
watch(() => mode.value === 'source', hidden => { if (!hidden) showTyped(); });

// The result is rendered only while it is shown
const html = computed(() => {
    if (mode.value === 'source') return '';
    const start = performance.now();
    const rendered = renderMarkdown(shownText.value, { resolveUrl: props.resolveUrl, sourceLines: true });
    renderMs = performance.now() - start;
    return rendered;
});

const sourceEl = ref(null);
const resultEl = ref(null);
const contentEl = ref(null);
/** @type {import('vue').ShallowRef<EditorView|null>} */
const view = shallowRef(null);

// The source pane is rendered the first time it is shown (HubPanel): the editor is made then
watch(sourceEl, el => {
    if (!el || view.value) return;
    view.value = createCodeEditor({
        parent: el,
        doc: text.value,
        path: props.path,
        readonly: props.readonly,
        ariaLabel: 'Markdown source',
        // A long line of text wraps, as in the result
        extensions: [EditorView.lineWrapping],
        onChange: t => { text.value = t; }
    });
    if (props.focusSource) view.value.focus();
}, { flush: 'post' });

// A text set from outside (Cancel, a reload) goes into the editor; its own changes are already there
watch(text, t => { if (view.value) setEditorText(view.value, t); });
watch(() => props.readonly, ro => { if (view.value) setEditorReadonly(view.value, ro); });

// ---- Scrolling together ---------------------------------------------------------------

/** The anchors of the result as it is laid out now; read again after a render or a resize */
let anchors = null;
const currentAnchors = () => anchors ??= anchorsOf(resultEl.value, view.value.state.doc.lines);

let link = null;
let resizeObserver = null;
watch([view, resultEl], ([v, result]) => {
    if (!v || !result || link) return;
    link = linkScroll({
        source: v.scrollDOM,
        result,
        resultTopFor: () => resultTopForLine(currentAnchors(), editorTopLine(v)),
        sourceTopFor: () => editorTopForLine(v, lineForResultTop(currentAnchors(), result.scrollTop)),
        enabled: () => split.value
    });
    if (typeof ResizeObserver !== 'undefined') {
        // lifetime: this component (disconnected in onBeforeUnmount). The result changes height when its
        // images load, and its pane when the panes are resized: the anchors move, the source leads
        resizeObserver = new ResizeObserver(() => {
            anchors = null;
            link?.syncResult();
        });
        resizeObserver.observe(result);
        if (contentEl.value) resizeObserver.observe(contentEl.value);
    }
    void nextTick(() => link?.syncResult());
}, { flush: 'post' });

// A new render, or both sides shown again: the result goes to the line at the top of the source
watch([html, split], () => {
    anchors = null;
    void nextTick(() => link?.syncResult());
}, { flush: 'post' });

onBeforeUnmount(() => {
    clearTimeout(renderTimer);
    link?.dispose();
    link = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    view.value?.destroy();
    view.value = null;
});

defineExpose({
    /** Puts the caret in the source (when it is shown) */
    focus: () => view.value?.focus()
});
</script>

<style scoped>
.md-split-editor {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
}

.md-split-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    border-bottom: 1px solid var(--ddb-border);
}

/* The host's buttons go to the right edge */
.md-mode {
    flex-shrink: 0;
    margin-right: auto;
    white-space: nowrap;
}

.md-mode-label {
    margin-left: var(--ddb-spacing-xs);
}

.md-split-panes {
    flex: 1;
    min-height: 0;
}

.md-source {
    flex: 1;
    min-height: 0;
}

.md-source :deep(.cm-editor) {
    height: 100%;
}

.md-source :deep(.cm-editor.cm-focused) {
    outline: none;
}

.md-result {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--ddb-bg);
}
</style>
