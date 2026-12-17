// @ts-check
/**
 * The other viewers of a drawing: what the drawing viewer offers when it cannot show the file (too large, unreadable).
 */
import { VIEWERS } from '@/libs/openItemDefaults';
import { viewerUrl } from '@/libs/views/viewLinks';

/** The view of the drawing viewer. */
export const DRAWING_VIEW = 'drawing';

/**
 * One button for each other viewer that accepts the entry, from the viewer table (a viewer that has several rows, the 3D
 * one, is one button).
 * @param {{ org: string, ds: string }} dataset
 * @param {{ path: string }} entry
 * @param {{ viewerOnly?: boolean, viewers?: ReadonlyArray<import('@/libs/openItemDefaults').ViewerRow> }} [options]
 *   viewerOnly: the page is embedded, so the other viewer is too
 * @returns {Array<{ id: string, label: string, icon: string, view: string, to: string }>}
 */
export function otherViewers(dataset, entry, { viewerOnly = false, viewers = VIEWERS } = {}) {
    const seen = new Set();
    const buttons = [];
    for (const row of viewers) {
        if (!row.view || row.view === DRAWING_VIEW || seen.has(row.view) || !row.accepts(entry)) continue;
        seen.add(row.view);
        buttons.push({
            id: row.id,
            label: row.label,
            icon: row.icon,
            view: row.view,
            to: viewerUrl({ baseUrl: '', org: dataset.org, ds: dataset.ds, path: entry.path, view: row.view, viewerOnly })
        });
    }
    return buttons;
}
