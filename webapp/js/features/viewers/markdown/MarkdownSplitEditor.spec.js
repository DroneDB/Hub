/**
 * The Markdown editor: the source, the result or both side by side, what it shows kept on the
 * device; the source keeps its editor (and undo history) while it is hidden; below `sm` there is
 * no side by side.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { EditorView } from '@codemirror/view';
import MarkdownSplitEditor from './MarkdownSplitEditor.vue';
import { PREF, getPref, setPref, removePref } from '@/libs/preferences';

const originalMatchMedia = window.matchMedia;
let wrapper;
let clock;

beforeEach(() => {
    removePref(PREF.MARKDOWN_EDITOR_MODE);
    // A render takes no time unless a test says otherwise: the editor waits for a pause in the
    // typing only after a slow render, and a slow machine must not make a render slow here
    clock = vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
    clock.mockRestore();
    wrapper?.unmount();
    wrapper = null;
    window.matchMedia = originalMatchMedia;
    removePref(PREF.MARKDOWN_EDITOR_MODE);
    document.body.innerHTML = '';
});

async function mountEditor(props = {}) {
    wrapper = mount(MarkdownSplitEditor, {
        props: { modelValue: '# Title\n\nSome **text**.', 'onUpdate:modelValue': v => wrapper.setProps({ modelValue: v }), ...props },
        global: { plugins: [PrimeVue] },
        attachTo: document.body
    });
    await flushPromises();
    return wrapper;
}

const panes = () => wrapper.find('.panel-splitter').classes();
const shown = () => panes().includes('panel-collapsed') ? 'preview' : panes().includes('panel-only-first') ? 'source' : 'split';
const modeButtons = () => wrapper.findAll('.md-mode button').map(b => b.text());
const chooseMode = async label => {
    await wrapper.findAll('.md-mode button').find(b => b.text() === label).trigger('click');
    await flushPromises();
};
const editorView = () => {
    const el = wrapper.find('.md-source .cm-editor');
    return el.exists() ? EditorView.findFromDOM(el.element) : null;
};
const result = () => wrapper.find('.md-result .md-content');
async function typeInEditor(text) {
    const view = editorView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    await flushPromises();
}

describe('MarkdownSplitEditor', () => {
    it('shows the source and the result side by side until chosen otherwise', async () => {
        await mountEditor();
        expect(modeButtons()).toEqual(['Markdown', 'Split', 'Preview']);
        expect(shown()).toBe('split');
        expect(editorView().state.doc.toString()).toBe('# Title\n\nSome **text**.');
        expect(result().find('h1').text()).toBe('Title');
        // The blocks of the result name their source lines: the two sides scroll together
        expect(result().find('h1').attributes('data-source-line')).toBe('0');
        expect(result().find('p').attributes('data-source-line')).toBe('2');
    });

    it('renders what is typed, and gives it to the page', async () => {
        await mountEditor();
        await typeInEditor('## Changed\n\n- one');
        expect(wrapper.emitted('update:modelValue').at(-1)).toEqual(['## Changed\n\n- one']);
        expect(result().find('h2').text()).toBe('Changed');
        expect(result().find('li').text()).toBe('one');
    });

    it('in a long file, whose render is slow, renders when the typing pauses', async () => {
        // Each render takes 100 ms: the result waits for a pause of 300 ms
        let now = 0;
        clock.mockImplementation(() => (now += 100));
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            await mountEditor();
            await typeInEditor('# One');
            await typeInEditor('# Two');
            expect(result().find('h1').text()).toBe('Title');
            vi.advanceTimersByTime(299);
            await flushPromises();
            expect(result().find('h1').text()).toBe('Title');
            vi.advanceTimersByTime(1);
            await flushPromises();
            expect(result().find('h1').text()).toBe('Two');

            // Shown again after the source alone: the text of now, without waiting
            await chooseMode('Markdown');
            await typeInEditor('# Three');
            await chooseMode('Split');
            expect(result().find('h1').text()).toBe('Three');
        } finally {
            vi.useRealTimers();
        }
    });

    it('loads the images of the text through resolveUrl', async () => {
        await mountEditor({ modelValue: '![chart](chart.png)', resolveUrl: url => `/files/${url}` });
        expect(result().find('img').attributes('src')).toBe('/files/chart.png');
    });

    it('shows the source alone, without rendering the result, and keeps the choice on the device', async () => {
        await mountEditor();
        await chooseMode('Markdown');
        expect(shown()).toBe('source');
        expect(result().element.innerHTML).toBe('');
        expect(getPref(PREF.MARKDOWN_EDITOR_MODE, '')).toBe('source');

        wrapper.unmount();
        await mountEditor();
        expect(shown()).toBe('source');
    });

    it('keeps the editor and its undo history while the source is hidden', async () => {
        await mountEditor();
        const view = editorView();
        await typeInEditor('# Typed');
        await chooseMode('Preview');
        expect(shown()).toBe('preview');
        expect(result().find('h1').text()).toBe('Typed');
        await chooseMode('Markdown');
        expect(editorView()).toBe(view);
        expect(view.state.doc.toString()).toBe('# Typed');
    });

    it('opened on the result alone, makes the source editor when it is first shown, with the text of then', async () => {
        setPref(PREF.MARKDOWN_EDITOR_MODE, 'preview');
        await mountEditor();
        expect(shown()).toBe('preview');
        expect(editorView()).toBeNull();
        await wrapper.setProps({ modelValue: '# Later' });
        await chooseMode('Split');
        expect(editorView().state.doc.toString()).toBe('# Later');
    });

    it('takes a text set by the page (Cancel) into the editor', async () => {
        await mountEditor();
        await wrapper.setProps({ modelValue: '# From the page' });
        expect(editorView().state.doc.toString()).toBe('# From the page');
    });

    it('is read-only while the page asks (a save on its way)', async () => {
        await mountEditor({ readonly: true });
        expect(editorView().state.readOnly).toBe(true);
        await wrapper.setProps({ readonly: false });
        expect(editorView().state.readOnly).toBe(false);
    });

    it('puts the caret in the source with focusSource', async () => {
        await mountEditor({ focusSource: true });
        expect(editorView().hasFocus).toBe(true);
    });

    it('has the page buttons in its toolbar', async () => {
        wrapper = mount(MarkdownSplitEditor, {
            props: { modelValue: '' },
            slots: { actions: '<button class="save">Save</button>' },
            global: { plugins: [PrimeVue] }
        });
        await flushPromises();
        expect(wrapper.find('.md-split-toolbar .save').exists()).toBe(true);
    });

    describe('below sm', () => {
        beforeEach(() => {
            window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
        });

        it('has no side by side, and shows the source for it', async () => {
            await mountEditor();
            expect(modeButtons()).toEqual(['Markdown', 'Preview']);
            expect(shown()).toBe('source');
            await chooseMode('Preview');
            expect(shown()).toBe('preview');
        });
    });
});
