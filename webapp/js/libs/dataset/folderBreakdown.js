// @ts-check
/**
 * What the files of a folder are, by type, for the detail panel when nothing is selected: the size of each type as bars
 * (largest first) and the count of each type as a donut (most first). The files of no known type (File) are told apart
 * by their extension (.zip, .txt), which says more than "File"; one without an extension stays File. The folders of the
 * folder are not in it: what they hold is not read. A bar selects the files of its type (breakdownKeyOf).
 *
 * A type has a colour by its place in the donut: the five types with the most files have the five hues of
 * TYPE_COLOURS, in that order, the rest fold into "Other" in grey. The bar of a type has the colour of its slice, so
 * the two charts name a type by the same colour; every bar and slice says its type in words too (no meaning in colour
 * alone). The hues, in this order and with the last next to the first (a ring), are apart for the colour-blind and on
 * the light and dark panel (checked with the dataviz palette validator); orange and red are left out (the Hub keeps
 * them off its controls).
 *
 * Pure: no DOM.
 */
import ddb from 'ddb';
import { countOf, extensionOf, formatBytes, formatNumber } from '@/libs/format';
import { getTypeDisplayName } from '@/libs/entryTypes';
import { shareText } from '@/libs/reports/reportTotals';
import { UNSET_COLOUR } from '@/libs/reports/reportStyling';

/** The hues of the types, by scheme: blue, aqua, yellow, magenta, green */
export const TYPE_COLOURS = Object.freeze({
    light: Object.freeze(['#257de0', '#00b894', '#f2a600', '#ee7fac', '#008a17']),
    dark: Object.freeze(['#338ced', '#00a888', '#d28e05', '#e24d8b', '#0aac23'])
});

/** The colour of the types folded into "Other" */
export const OTHER_COLOUR = UNSET_COLOUR;

/**
 * @typedef {{ key: string, label: string, count: number, size: number, sizeText: string, colour: string,
 *   width: string, title: string }} TypeBar
 * @typedef {{ key: string, label: string, count: number, share: string, colour: string }} TypeCount
 * @typedef {{ bars: TypeBar[], donut: { key: string, title: string, middle: { number: string, word: string },
 *   counts: TypeCount[] } }} FolderBreakdown
 */

/**
 * The type of a file in the breakdown: its entry type, or for a file of no known type its extension. The key of a bar,
 * so the page selects the files of a bar with it.
 * @param {any} entry
 * @returns {string}
 */
export function breakdownKeyOf(entry) {
    const extension = entry.type === ddb.entry.type.GENERIC ? extensionOf(entry.path) : '';
    return extension ? `.${extension}` : String(entry.type);
}

/** @param {any} entry @returns {string} the name of the type of breakdownKeyOf */
const labelOf = entry => {
    const key = breakdownKeyOf(entry);
    return key.startsWith('.') ? key : getTypeDisplayName(entry.type);
};

/**
 * The breakdown of the files among `items`, or null when there is no file.
 * @param {Array<any>} items  explorer items of the folder
 * @param {'light'|'dark'} [scheme]
 * @returns {FolderBreakdown | null}
 */
export function folderBreakdown(items, scheme = 'light') {
    /** @type {Map<string, { key: string, label: string, count: number, size: number }>} */
    const byType = new Map();
    for (const item of items || []) {
        const entry = item?.entry;
        if (!entry || ddb.entry.isDirectory(entry)) continue;
        const key = breakdownKeyOf(entry);
        const type = byType.get(key) ?? { key, label: labelOf(entry), count: 0, size: 0 };
        type.count++;
        if (typeof entry.size === 'number') type.size += entry.size;
        byType.set(key, type);
    }
    const types = [...byType.values()];
    if (!types.length) return null;

    const hues = TYPE_COLOURS[scheme] ?? TYPE_COLOURS.light;
    const byCount = [...types].sort((a, b) => b.count - a.count || b.size - a.size || a.label.localeCompare(b.label));
    /** @type {Map<string, string>} */
    const colour = new Map(byCount.map((t, i) => [t.key, hues[i] ?? OTHER_COLOUR]));
    const shown = byCount.slice(0, hues.length);
    const others = byCount.slice(hues.length);
    const files = types.reduce((sum, t) => sum + t.count, 0);
    const slices = others.length
        ? [...shown, { key: 'other', label: 'Other', count: others.reduce((sum, t) => sum + t.count, 0) }]
        : shown;

    const largest = Math.max(...types.map(t => t.size));
    const bars = [...types].sort((a, b) => b.size - a.size || b.count - a.count || a.label.localeCompare(b.label)).map(t => {
        const sizeText = formatBytes(t.size);
        return {
            ...t,
            sizeText,
            colour: colour.get(t.key) ?? OTHER_COLOUR,
            // A type of a few bytes still shows a sliver next to one of gigabytes
            width: largest > 0 ? `${Math.max(1, (t.size / largest) * 100)}%` : '0',
            title: `${t.label}: ${countOf(t.count, 'file')}, ${sizeText}. Click to select them`
        };
    });

    return {
        bars,
        donut: {
            key: 'types',
            // No heading: the panel shows the two charts without one
            title: '',
            middle: { number: formatNumber(files, 0), word: files === 1 ? 'file' : 'files' },
            counts: slices.map(t => ({
                key: t.key, label: t.label, count: t.count, share: shareText(t.count, files), colour: colour.get(t.key) ?? OTHER_COLOUR
            }))
        }
    };
}
