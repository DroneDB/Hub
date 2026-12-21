// @ts-check
/**
 * Set Coordinate System for rasters: the heavy tool `set-raster-crs` writes a coordinate system into the TIFF files
 * of a dataset (the pixels and the coordinates do not change), and the Registry answers a preview and suggestions for it.
 * What decides who is offered the tool, which entry is the one whose build fails for want of a coordinate system, and the
 * words the dialog and the views say about a coordinate system, are here, for the menu, the dialog, the detail panel and
 * the file dialog to share.
 */
import ddb from 'ddb';
import { can } from '@/libs/datasetPermissions';
import { taskToolOffered } from '@/libs/tasks/taskTools';
import { horizontalDefinition } from '@/libs/map/crsDefinition';
import { wktIdentity } from '@/libs/map/wktText';

/** The tool id of the heavy-task API. */
export const SET_RASTER_CRS_TOOL = 'set-raster-crs';

/** The most files one preview, one request for suggestions and one task take. */
export const SELECTION_LIMIT = 100;

// A TIFF without a coordinate system is indexed as a plain image (or a panorama, when it is wide)
const ELIGIBLE_TYPES = new Set([ddb.entry.type.GEORASTER, ddb.entry.type.IMAGE, ddb.entry.type.PANORAMA]);

/**
 * Whether the tool takes the entry: a .tif, .tiff or .cog (in any letter case) that is a georaster, an image or a panorama.
 * @param {any} entry
 */
export function isEligibleRaster(entry) {
    return !!entry && ELIGIBLE_TYPES.has(entry.type) && /\.(tiff?|cog)$/i.test(entry.path || '');
}

/**
 * Whether the build of the entry fails for want of a coordinate system: a georaster whose indexed `projection` is absent
 * or empty, or has no horizontal part that can be placed on the Earth (a local system). Decided from the entry alone: the
 * text of an error says nothing, and an entry indexed before the tool existed is found without a rescan.
 * @param {any} entry
 */
export function isAffectedEntry(entry) {
    if (!entry || entry.type !== ddb.entry.type.GEORASTER) return false;
    const projection = entry.properties?.projection;
    if (typeof projection !== 'string' || projection.trim() === '') return true;
    return horizontalDefinition(projection) === null;
}

/**
 * What the views say of an affected entry: it has no coordinate system, or a local one, and so no position on the map.
 * @param {string} [name]  the file name, when the text names it
 */
export const noPositionText = name => `${name ? `The file '${name}'` : 'This file'} has a local coordinate system or none, so it has no position on the map.`;

/**
 * Whether the user is offered the tool for these entries: the user may edit, the server offers the tool, and there are from
 * one to the selection limit of entries, all eligible.
 * @param {Parameters<typeof can>[1]} permissions
 * @param {any[]} entries
 */
export function canSetRasterCrs(permissions, entries) {
    return entries.length >= 1 && entries.length <= SELECTION_LIMIT && entries.every(isEligibleRaster) &&
        can('entry.edit', permissions) && taskToolOffered(SET_RASTER_CRS_TOOL);
}

/**
 * @typedef {{ kind: string, name: string | null, epsg: number | null }} CrsSummary  a coordinate system as the Registry
 *   describes it: `kind` is none, local, projected, geographic or geocentric
 */

/**
 * The words for a coordinate system: "None", "Local", or the EPSG code with the name when it has them.
 * @param {CrsSummary | null | undefined} crs
 * @returns {string}
 */
export function crsLabel(crs) {
    if (!crs || crs.kind === 'none') return 'None';
    if (crs.kind === 'local') return crs.name ? `Local (${crs.name})` : 'Local';
    return [crs.epsg ? `EPSG:${crs.epsg}` : '', crs.name].filter(Boolean).join(' ') || crs.kind;
}

/**
 * The words for the coordinate system an entry says it has, for the time before the Registry is asked.
 * @param {any} entry
 * @returns {string}
 */
export function indexedCrsLabel(entry) {
    const projection = entry?.properties?.projection;
    if (typeof projection !== 'string' || projection.trim() === '') return 'None';
    if (isAffectedEntry(entry)) return 'Local';
    // A code as it is, or the name and code a WKT states
    const { name, epsg } = wktIdentity(projection) ?? { name: null, epsg: Number(/^EPSG:(\d+)$/i.exec(projection.trim())?.[1]) || null };
    return [epsg ? `EPSG:${epsg}` : '', name].filter(Boolean).join(' ') || 'Set';
}

/** Whether a coordinate system puts a raster on the map: a projected or a geographic one. @param {CrsSummary | null | undefined} crs */
export const isUsableCrs = crs => !!crs && (crs.kind === 'projected' || crs.kind === 'geographic');

/**
 * The position of a center as text: latitude, then longitude, in degrees.
 * @param {number[] | null | undefined} center  [longitude, latitude]
 * @returns {string}
 */
export function centerText(center) {
    if (!Array.isArray(center) || center.length < 2) return '';
    return `${center[1].toFixed(5)}, ${center[0].toFixed(5)}`;
}

/** A distance in kilometres without trailing zeros: 0.4, 12, 0.06. @param {number} km */
function kilometres(km) {
    return String(Number(km.toFixed(2)));
}

/**
 * What a piece of evidence of a suggestion says, in words.
 * @param {{ source: string, text?: string, files?: number, nearestKm?: number, path?: string }} evidence
 * @returns {string}
 */
export function evidenceText(evidence) {
    switch (evidence.source) {
        case 'file-trace':
            return evidence.text ? `The name "${evidence.text}" is still in the file` : 'This name is still in the file';
        case 'companion':
            return evidence.path ? `The file ${ddb.pathutils.basename(evidence.path)} next to it gives it` : 'A file next to it gives it';
        case 'dataset': {
            const files = evidence.files ?? 0;
            const nearest = typeof evidence.nearestKm === 'number' ? `, the nearest ${kilometres(evidence.nearestKm)} km away` : '';
            return `Used by ${files} ${files === 1 ? 'raster' : 'rasters'} in this dataset${nearest}`;
        }
        default:
            return '';
    }
}

/** The name of a suggested coordinate system: its code and name, or a word for one that has neither (a WKT). @param {{ name?: string | null, epsg?: number | null }} suggestion */
function suggestionLabel({ name, epsg }) {
    return [epsg ? `EPSG:${epsg}` : '', name].filter(Boolean).join(' ') || 'A coordinate system defined in full';
}

/**
 * @typedef {{ crs: string, label: string, paths: string[], evidence: string[] }} SuggestionGroup  one coordinate system
 *   suggested: the files it applies to, and the distinct words of the evidence for it
 */

/**
 * The suggestions of all the files as one list: the same coordinate system suggested for several files is one entry. The
 * one that applies to the most files is first.
 * @param {{ path: string, suggestions?: { crs: string, name?: string | null, epsg?: number | null, evidence?: any[] }[] }[]} files
 * @returns {SuggestionGroup[]}
 */
export function groupSuggestions(files) {
    /** @type {Map<string, SuggestionGroup>} */
    const byCrs = new Map();
    for (const file of files || []) {
        for (const suggestion of file.suggestions || []) {
            let group = byCrs.get(suggestion.crs);
            if (!group) {
                group = { crs: suggestion.crs, label: suggestionLabel(suggestion), paths: [], evidence: [] };
                byCrs.set(suggestion.crs, group);
            }
            group.paths.push(file.path);
            for (const text of (suggestion.evidence || []).map(evidenceText).filter(Boolean)) {
                if (!group.evidence.includes(text)) group.evidence.push(text);
            }
        }
    }
    return [...byCrs.values()].sort((a, b) => b.paths.length - a.paths.length);
}
