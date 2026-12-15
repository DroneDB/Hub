// @ts-check
/**
 * The measurements of the map (the GeoJSON that exportMeasurements gives) as an ASCII DXF file of release 12 (AC1009):
 * a layer for each group, a POINT and a TEXT for a point, a POLYLINE for a line or a ring, a TEXT with the name and
 * the value of a line or a polygon. Coordinates are those of the survey CRS, in its unit. Pure, with no heavy import,
 * so that the export loads it when it is asked for.
 *
 * Release 12 has no unicode and no free layer names, so the text is written in Windows-1252 (a character outside it as
 * \U+XXXX, `?` above U+FFFF) and a layer name keeps to A-Z, 0-9, `_`, `-` and `$`. A name that a user or an uploaded raster gives can
 * hold a line break, which would add entities to the file: no string leaves here with a control character.
 */
import { elevationUnitOf } from '@/libs/map/linearUnits';
import { exportTimeStamp, safeFileNamePart } from '@/libs/fileName';
import { crsFileLabel } from '@/libs/map/surveyCrs';
import { groupsById, isNumber, measurementName, measurementValue, plainNumber, simpleGeometries } from '@/libs/map/measurementExportInfo';

/**
 * The part of a survey CRS that a DXF needs (the result of surveyCrsOf).
 * @typedef {{
 *   kind: string,
 *   name?: string|null,
 *   epsg?: number|string|null,
 *   unit?: { code?: string, name?: string, metresPerUnit: number } | null,
 *   project: (lon: number, lat: number) => number[]
 * }} DxfCrs
 */

/** The layer of the measurements that belong to no group */
const UNGROUPED_LAYER = 'MEASUREMENTS';
const UNGROUPED_KEY = 'none';
const MAX_LAYER_NAME = 31;
/** A string of a DXF of release 12 holds at most 255 characters */
const MAX_TEXT = 255;
/** The text height, in metres, of the diagonal of the drawing divided by this, kept between the two limits */
const TEXT_HEIGHT_DIVISOR = 200;
const MIN_TEXT_HEIGHT_M = 0.25;
const MAX_TEXT_HEIGHT_M = 10;
const COLOUR_COUNT = 7;

/** Thrown when there is no survey CRS to write the file in: the caller tells the user why */
export class DxfCrsMissingError extends Error {
    constructor() {
        super('There is no survey CRS to write a DXF in');
        this.name = 'DxfCrsMissingError';
        this.code = 'no-survey-crs';
    }
}

// The characters of Windows-1252 above 0x7F that unicode puts elsewhere than at the same number (0x80 to 0x9F)
const CP1252_HIGH = new Map([
    [0x20AC, 0x80], [0x201A, 0x82], [0x0192, 0x83], [0x201E, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
    [0x02C6, 0x88], [0x2030, 0x89], [0x0160, 0x8A], [0x2039, 0x8B], [0x0152, 0x8C], [0x017D, 0x8E], [0x2018, 0x91],
    [0x2019, 0x92], [0x201C, 0x93], [0x201D, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02DC, 0x98],
    [0x2122, 0x99], [0x0161, 0x9A], [0x203A, 0x9B], [0x0153, 0x9C], [0x017E, 0x9E], [0x0178, 0x9F]
]);

// Control characters (also those of the C1 range and the line and paragraph separators), which end a DXF line
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g;

/**
 * A string as a DXF line: control characters (a line break above all) become one space, then each character is a
 * Windows-1252 character, or \U+XXXX. The escape of release 12 has four hex digits, so a character above U+FFFF (an
 * emoji) is `?`. The result holds characters of one byte only. It is cut before it passes the 255 characters of a DXF
 * string, never inside an escape.
 * @param {unknown} value
 * @returns {string}
 */
export function dxfText(value) {
    const clean = String(value ?? '').replace(CONTROL_CHARACTERS, ' ').trim();
    let out = '';
    // By code point: the two halves of a character above U+FFFF are one character, not two escapes
    for (const character of clean) {
        const code = /** @type {number} */ (character.codePointAt(0));
        let piece;
        if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) piece = character;
        else if (CP1252_HIGH.has(code)) piece = String.fromCharCode(/** @type {number} */ (CP1252_HIGH.get(code)));
        else if (code > 0xFFFF) piece = '?';
        else piece = `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
        if (out.length + piece.length > MAX_TEXT) break;
        out += piece;
    }
    return out;
}

/**
 * The name of a layer for a group name: upper case, only A-Z, 0-9, `_`, `-` and `$` (any other character is `_`), at
 * most 31 characters.
 * @param {unknown} name
 * @returns {string}
 */
export function layerNameOf(name) {
    return Array.from(String(name ?? '').toUpperCase().replace(CONTROL_CHARACTERS, ' ').trim())
        .map(c => (/[A-Z0-9_$-]/.test(c) ? c : '_'))
        .slice(0, MAX_LAYER_NAME)
        .join('');
}

/**
 * The layers of a file, given in the order the groups are first used: two groups whose names give the same layer name
 * get `_2`, `_3`, ...
 */
class LayerNames {
    constructor() {
        // The layer of the measurements of no group is always MEASUREMENTS, whatever group is met first
        /** @type {Map<string, string>} key of the group to its layer name */
        this.byKey = new Map([[UNGROUPED_KEY, UNGROUPED_LAYER]]);
        /** @type {Set<string>} */
        this.taken = new Set([UNGROUPED_LAYER]);
        /** @type {string[]} the layers in use, in the order of their first use */
        this.used = [];
    }

    /**
     * @param {string} key
     * @param {string} wanted  the name the layer would have
     * @returns {string}
     */
    layerFor(key, wanted) {
        let name = this.byKey.get(key);
        if (!name) {
            const base = layerNameOf(wanted) || UNGROUPED_LAYER;
            name = base;
            for (let n = 2; this.taken.has(name); n++) {
                const suffix = `_${n}`;
                name = base.slice(0, MAX_LAYER_NAME - suffix.length) + suffix;
            }
            this.taken.add(name);
            this.byKey.set(key, name);
        }
        if (!this.used.includes(name)) this.used.push(name);
        return name;
    }

    /** @returns {string[]} the layers in use */
    names() {
        return [...this.used];
    }
}

/** A coordinate as DXF writes it: plain decimal, a decimal point always */
const dxfNumber = (/** @type {number} */ n) => {
    const text = plainNumber(n, 6);
    return text.includes('.') ? text : `${text}.0`;
};

/**
 * The point inside a polygon where its label goes, as the map places a tooltip (the middle of the widest stretch of
 * the horizontal line through the middle of the polygon). Falls back to the mean of the vertices.
 * @param {number[][][]} rings  projected rings, the outer one first
 * @returns {number[]}
 */
export function interiorPointOf(rings) {
    const outer = rings[0] ?? [];
    if (!outer.length) return [0, 0];
    const ys = outer.map(p => p[1]);
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    /** @type {number[]} */
    const crossings = [];
    for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
            const [x1, y1] = ring[i];
            const [x2, y2] = ring[(i + 1) % ring.length];
            // An edge counts when the line passes between its ends, one end included and the other not
            if ((y1 <= y) !== (y2 <= y)) crossings.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
        }
    }
    crossings.sort((a, b) => a - b);
    let best = null;
    for (let i = 0; i + 1 < crossings.length; i += 2) {
        const width = crossings[i + 1] - crossings[i];
        if (!best || width > best.width) best = { width, x: (crossings[i] + crossings[i + 1]) / 2 };
    }
    if (best) return [best.x, y];
    return [outer.reduce((s, p) => s + p[0], 0) / outer.length, outer.reduce((s, p) => s + p[1], 0) / outer.length];
}

/**
 * The comment that opens the file: the name and the EPSG code of the CRS.
 * @param {DxfCrs} crs
 * @returns {string}
 */
function crsComment(crs) {
    const epsg = String(crs.epsg ?? '').trim();
    const details = [epsg ? `EPSG:${epsg}` : '', String(crs.name ?? '').trim()].filter(Boolean).join(' ');
    return dxfText(`CRS: ${details || 'unknown'}`);
}

/**
 * The unit of the coordinates as the comment of the file says it: its name, with its code when that is another text
 * ("US survey foot (ftUS)": a foot alone does not tell the two feet apart).
 * @param {DxfCrs['unit']} unit
 * @returns {string}
 */
function unitComment(unit) {
    const name = String(unit?.name ?? '').trim();
    const code = String(unit?.code ?? '').trim();
    if (!name) return code || 'unknown';
    return code && code !== name ? `${name} (${code})` : name;
}

/**
 * The z of a part of a feature in the unit of the CRS: the elevation of a point (metres), the level of a contour when
 * its unit is a length. Zero for any other measurement, and for a line or a polygon that carries an elevation: the
 * stored elevation is the one of a point, as the CSV and the KML read it.
 * @param {Record<string, any>} props
 * @param {string} partType  the type of the simple geometry
 * @param {number} metresPerUnit  of the CRS
 * @returns {{ z: number, hasElevation: boolean }}
 */
function elevationOf(props, partType, metresPerUnit) {
    if (props.measurementType === 'contour') {
        const unit = elevationUnitOf(props.unit);
        return unit && isNumber(props.elev)
            ? { z: (props.elev * unit.metresPerUnit) / metresPerUnit, hasElevation: true }
            : { z: 0, hasElevation: false };
    }
    return partType === 'Point' && isNumber(props.elevation)
        ? { z: props.elevation / metresPerUnit, hasElevation: true }
        : { z: 0, hasElevation: false };
}

/**
 * @typedef {{ kind: 'point', layer: string, x: number, y: number, z: number }
 *   | { kind: 'polyline', layer: string, closed: boolean, z: number, vertices: number[][] }
 *   | { kind: 'text', layer: string, x: number, y: number, z: number, text: string }} DxfItem
 */

/**
 * The entities of the measurements, with the bounds of all their coordinates.
 * @param {{ features?: any[] }|null|undefined} geojson
 * @param {Map<string, any>} groups
 * @param {DxfCrs} crs
 * @param {number} metresPerUnit
 */
function collectItems(geojson, groups, crs, metresPerUnit) {
    const layers = new LayerNames();
    /** @type {DxfItem[]} */
    const items = [];
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    let pointsWithoutElevation = 0;
    let withoutGeometry = 0;

    /** @param {number[]} p */
    const grow = p => {
        bounds.minX = Math.min(bounds.minX, p[0]);
        bounds.maxX = Math.max(bounds.maxX, p[0]);
        bounds.minY = Math.min(bounds.minY, p[1]);
        bounds.maxY = Math.max(bounds.maxY, p[1]);
    };
    /** @param {any} lonLat @returns {number[]|null} */
    const project = lonLat => {
        if (!Array.isArray(lonLat) || !isNumber(lonLat[0]) || !isNumber(lonLat[1])) return null;
        const xy = crs.project(lonLat[0], lonLat[1]);
        if (!xy || !isNumber(xy[0]) || !isNumber(xy[1])) return null;
        grow(xy);
        return [xy[0], xy[1]];
    };
    /** @param {any[]} positions */
    const projectAll = positions => (positions ?? []).map(project).filter(/** @returns {p is number[]} */ p => p !== null);

    for (const feature of geojson?.features ?? []) {
        if (!feature || typeof feature !== 'object') continue;
        const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
        const parts = simpleGeometries(feature.geometry);
        // A DXF has no entity without coordinates: the feature is counted, so that the user hears it is not in the file,
        // and it does not add its layer to the table
        if (!parts.length) {
            withoutGeometry++;
            continue;
        }
        const entitiesBefore = items.length;

        const groupId = props.groupId === undefined || props.groupId === null ? null : String(props.groupId);
        const group = groupId === null ? undefined : groups.get(groupId);
        const layer = group ? layers.layerFor(`group:${groupId}`, group.name ?? '') : layers.layerFor(UNGROUPED_KEY, UNGROUPED_LAYER);
        const name = measurementName(props);
        const value = measurementValue(props);
        const label = dxfText([name, value?.text].filter(Boolean).join(' '));
        let labelled = false;

        for (const part of parts) {
            const { z, hasElevation } = elevationOf(props, part.type, metresPerUnit);
            if (part.type === 'Point') {
                const p = project(part.coordinates);
                if (!p) continue;
                items.push({ kind: 'point', layer, x: p[0], y: p[1], z });
                if (!hasElevation) pointsWithoutElevation++;
                const pointLabel = dxfText(name);
                if (pointLabel) items.push({ kind: 'text', layer, x: p[0], y: p[1], z, text: pointLabel });
                continue;
            }

            const rings = part.type === 'Polygon'
                // A ring of GeoJSON repeats its first position; a closed POLYLINE closes by itself
                ? part.coordinates.map((/** @type {any[]} */ r) => projectAll(r).filter((p, i, all) => !(i === all.length - 1 && i > 0 && p[0] === all[0][0] && p[1] === all[0][1])))
                : [projectAll(part.coordinates)];
            const minimum = part.type === 'Polygon' ? 3 : 2;
            const kept = rings.filter((/** @type {number[][]} */ r) => r.length >= minimum);
            for (const vertices of kept) items.push({ kind: 'polyline', layer, closed: part.type === 'Polygon', z, vertices });

            // One label for a measurement, where its tooltip is on the map
            if (!labelled && label && kept.length) {
                labelled = true;
                const at = part.type === 'Polygon' ? interiorPointOf(kept) : kept[0][kept[0].length - 1];
                items.push({ kind: 'text', layer, x: at[0], y: at[1], z, text: label });
            }
        }
        // Nor are coordinates it cannot project, or a line or a ring of too few of them
        if (items.length === entitiesBefore) withoutGeometry++;
    }
    return { items, bounds, layers: layers.names(), pointsWithoutElevation, withoutGeometry };
}

/**
 * The height of a text: 1/200 of the diagonal of the drawing, between 0.25 m and 10 m, in the unit of the CRS.
 * @param {{ minX: number, minY: number, maxX: number, maxY: number }} bounds
 * @param {number} metresPerUnit
 * @returns {number}
 */
function textHeightOf(bounds, metresPerUnit) {
    const diagonal = Number.isFinite(bounds.minX) ? Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
    const low = MIN_TEXT_HEIGHT_M / metresPerUnit;
    const high = MAX_TEXT_HEIGHT_M / metresPerUnit;
    return Math.min(high, Math.max(low, diagonal / TEXT_HEIGHT_DIVISOR));
}

/**
 * The lines of a DXF file: a group code and its value, one after the other.
 * @param {DxfItem[]} items
 * @param {string[]} layers
 * @param {DxfCrs} crs
 * @param {number} textHeight
 * @param {string[]} notes  more comments for the top of the file, one line each
 * @returns {string}
 */
function dxfDocument(items, layers, crs, textHeight, notes) {
    /** @type {(string|number)[]} */
    const lines = [];
    /** @param {number} code @param {string|number} value */
    const add = (code, value) => { lines.push(code, value); };

    add(999, crsComment(crs));
    add(999, dxfText(`Unit: ${unitComment(crs.unit)}`));
    for (const note of notes) {
        const line = dxfText(note);
        if (line) add(999, line);
    }
    add(0, 'SECTION'); add(2, 'HEADER');
    add(9, '$ACADVER'); add(1, 'AC1009');
    add(9, '$DWGCODEPAGE'); add(3, 'ANSI_1252');
    add(0, 'ENDSEC');

    add(0, 'SECTION'); add(2, 'TABLES');
    add(0, 'TABLE'); add(2, 'LAYER'); add(70, layers.length);
    layers.forEach((name, i) => {
        add(0, 'LAYER'); add(2, name); add(70, 0); add(62, (i % COLOUR_COUNT) + 1); add(6, 'CONTINUOUS');
    });
    add(0, 'ENDTAB');
    add(0, 'ENDSEC');

    add(0, 'SECTION'); add(2, 'ENTITIES');
    for (const item of items) {
        if (item.kind === 'point') {
            add(0, 'POINT'); add(8, item.layer);
            add(10, dxfNumber(item.x)); add(20, dxfNumber(item.y)); add(30, dxfNumber(item.z));
        } else if (item.kind === 'text') {
            add(0, 'TEXT'); add(8, item.layer);
            add(10, dxfNumber(item.x)); add(20, dxfNumber(item.y)); add(30, dxfNumber(item.z));
            add(40, dxfNumber(textHeight)); add(1, item.text);
        } else {
            // Flag 1 closes the polyline, 8 makes it 3D (a polyline at a level other than zero)
            const threeD = item.z !== 0;
            add(0, 'POLYLINE'); add(8, item.layer); add(66, 1);
            add(10, '0.0'); add(20, '0.0'); add(30, '0.0');
            add(70, (item.closed ? 1 : 0) + (threeD ? 8 : 0));
            for (const [x, y] of item.vertices) {
                add(0, 'VERTEX'); add(8, item.layer);
                add(10, dxfNumber(x)); add(20, dxfNumber(y)); add(30, dxfNumber(item.z));
                if (threeD) add(70, 32);
            }
            add(0, 'SEQEND'); add(8, item.layer);
        }
    }
    add(0, 'ENDSEC');
    add(0, 'EOF');
    return lines.join('\n') + '\n';
}

/**
 * The bytes of a string of one-byte characters (what dxfText gives, and the ASCII of the rest).
 * @param {string} text
 * @returns {Uint8Array}
 */
function toBytes(text) {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xFF;
    return bytes;
}

/**
 * The measurements as a DXF file in the survey CRS.
 * @param {{ features?: any[] }|null|undefined} geojson  the FeatureCollection of the export
 * @param {{ groups?: { id?: string, name?: string }[], crs: DxfCrs|null|undefined, notes?: string[] }} options
 *   `notes` are comments written after the CRS (what a person who gets the file should know), each cleaned as any string
 * @returns {{ bytes: Uint8Array, entityCount: number, pointsWithoutElevation: number, withoutGeometry: number, fileName: string }}
 *   `withoutGeometry`: the measurements that are not in the file, having no geometry (or none a DXF can draw)
 * @throws {DxfCrsMissingError} when there is no survey CRS (kind `none`)
 */
export function measurementsToDxf(geojson, { groups = [], crs, notes = [] } = /** @type {any} */ ({})) {
    if (!crs || crs.kind === 'none' || typeof crs.project !== 'function') throw new DxfCrsMissingError();
    const metresPerUnit = crs.unit?.metresPerUnit && crs.unit.metresPerUnit > 0 ? crs.unit.metresPerUnit : 1;

    const { items, bounds, layers, pointsWithoutElevation, withoutGeometry } = collectItems(geojson, groupsById(groups), crs, metresPerUnit);
    const text = dxfDocument(items, layers, crs, textHeightOf(bounds, metresPerUnit), notes);
    return {
        bytes: toBytes(text),
        entityCount: items.length,
        pointsWithoutElevation,
        withoutGeometry,
        fileName: `measurements_${safeFileNamePart(crsFileLabel({ epsg: crs.epsg ? Number(crs.epsg) : null, name: String(crs.name ?? '').trim() || null }))}_${exportTimeStamp()}.dxf`
    };
}
