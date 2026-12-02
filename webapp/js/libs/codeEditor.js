// @ts-check
/**
 * The Hub's CodeMirror text editor: line numbers, the active line, undo history, bracket matching,
 * the colours of the Hub's tokens (libs/codeEditorTheme.js) and the syntax of the file's type
 * (getLanguageMode of libs/textFileUtils.js). One setup for every place a file of a dataset is
 * edited as text (the text editor dialog, the Markdown editor).
 *
 *   const view = createCodeEditor({ parent, doc: text, path: entry.path, onChange: t => { text = t; } });
 *   ...
 *   view.destroy();
 */
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { xml } from '@codemirror/lang-xml';
import { syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { codeEditorTheme, codeHighlightStyle } from '@/libs/codeEditorTheme';
import { getLanguageMode } from '@/libs/textFileUtils';

/** The read-only switch of each editor (setEditorReadonly) */
const readonlySwitches = new WeakMap();

/** The syntax of each language mode of getLanguageMode (none for plain text) */
const LANGUAGES = Object.freeze({ json, markdown, xml });

// The editor fills its container; the text is in a monospace font and the caret and gutter in the Hub's colours
const layoutTheme = EditorView.theme({
    '&': {
        height: '100%',
        fontSize: '1rem'
    },
    '.cm-scroller': {
        overflow: 'auto',
        fontFamily: "Consolas, Monaco, 'Andale Mono', 'Ubuntu Mono', monospace"
    },
    '.cm-content': {
        caretColor: 'var(--ddb-text)'
    },
    '&.cm-focused .cm-cursor': {
        borderLeftColor: 'var(--ddb-text)'
    },
    '.cm-gutters': {
        backgroundColor: 'var(--ddb-bg-subtle)',
        borderRight: 'var(--ddb-border-width) solid var(--ddb-border)'
    }
});

/**
 * @param {{
 *   parent: Element,
 *   doc: string,
 *   path?: string,
 *   readonly?: boolean,
 *   ariaLabel?: string,
 *   onChange?: (text: string) => void,
 *   extensions?: import('@codemirror/state').Extension[]
 * }} options
 *   path: the file's path, for its syntax; ariaLabel: the name of the editing area for assistive
 *   technology; onChange: the whole text after each change; extensions: more of the caller's own
 * @returns {EditorView}
 */
export function createCodeEditor({ parent, doc, path = '', readonly = false, ariaLabel = 'File contents', onChange, extensions = [] }) {
    const language = LANGUAGES[getLanguageMode(path)];
    const readonlySwitch = new Compartment();
    const view = new EditorView({
        state: EditorState.create({
            doc,
            extensions: [
                // The editing area is a contenteditable div: its name for assistive technology
                EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
                lineNumbers(),
                highlightActiveLine(),
                highlightActiveLineGutter(),
                history(),
                bracketMatching(),
                // The colours are the Hub's tokens: the editor reads in both themes
                syntaxHighlighting(codeHighlightStyle),
                codeEditorTheme,
                keymap.of([...defaultKeymap, ...historyKeymap]),
                layoutTheme,
                ...(language ? [language()] : []),
                readonlySwitch.of(EditorState.readOnly.of(readonly)),
                ...(onChange ? [EditorView.updateListener.of(update => {
                    if (update.docChanged) onChange(update.state.doc.toString());
                })] : []),
                ...extensions
            ]
        }),
        parent
    });
    readonlySwitches.set(view, readonlySwitch);
    return view;
}

/**
 * Makes the text of an editor of createCodeEditor read-only (a save on its way) or editable again.
 * @param {EditorView} view
 * @param {boolean} readonly
 */
export function setEditorReadonly(view, readonly) {
    const readonlySwitch = readonlySwitches.get(view);
    if (!readonlySwitch || view.state.readOnly === readonly) return;
    view.dispatch({ effects: readonlySwitch.reconfigure(EditorState.readOnly.of(readonly)) });
}

/**
 * Replaces the whole text of the editor (a format, a text set from outside); nothing when it is already that text.
 * @param {EditorView} view
 * @param {string} text
 */
export function setEditorText(view, text) {
    const doc = view.state.doc;
    if (doc.toString() === text) return;
    view.dispatch({ changes: { from: 0, to: doc.length, insert: text } });
}
