// @ts-check
/**
 * The measurements of the map (the GeoJSON that exportMeasurements gives) as a KML document in WGS 84: one Placemark
 * for each measurement, with its colours, its width and its type, group, value and unit as extended data. Pure text
 * work, so that the export loads it when it is asked for.
 */

import { groupsById, isNumber, measurementName, measurementValue, plainNumber, simpleGeometries } from '@/libs/map/measurementExportInfo';

/** @typedef {import('@/libs/map/measurementExportInfo').MeasurementGroup} MeasurementGroup */

// The characters an XML 1.0 document cannot hold
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/**
 * Text as the content of an XML element or attribute.
 * @param {unknown} value
 * @returns {string}
 */
export function xmlEscape(value) {
    return String(value ?? '')
        .replace(XML_FORBIDDEN, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Text as the content of an HTML description: a viewer reads a KML description as HTML, so a name typed by one user
 * must not become markup in the viewer of another. A line break becomes a break of the markup written here.
 * @param {unknown} value
 * @returns {string}
 */
function htmlText(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\r\n|\r|\n/g, '<br>');
}

// What a measurement without a colour is drawn with (the blue of the measure tools)
const DEFAULT_STROKE = '#3388ff';
// A polygon without a fill opacity is filled lightly, as the map draws it
const DEFAULT_FILL_OPACITY = 0.2;

/**
 * A colour of a file (`#rgb`, `#rrggbb`) as its red, green and blue, or null for any other text.
 * @param {unknown} colour
 * @returns {[number, number, number]|null}
 */
function rgbOf(colour) {
    if (typeof colour !== 'string') return null;
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim());
    if (!m) return null;
    const hex = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/**
 * A colour as KML writes it: aabbggrr.
 * @param {unknown} colour  `#rrggbb`
 * @param {unknown} opacity  0 to 1; 1 when it is not a number
 * @param {string} fallback  the colour to use when `colour` is not one
 * @returns {string}
 */
function kmlColour(colour, opacity, fallback) {
    const [r, g, b] = rgbOf(colour) ?? rgbOf(fallback) ?? [0x33, 0x88, 0xff];
    const alpha = Math.round(Math.min(1, Math.max(0, isNumber(opacity) ? opacity : 1)) * 255);
    return [alpha, b, g, r].map(n => n.toString(16).padStart(2, '0')).join('');
}

/**
 * The style of a Placemark from the colours and the width of the measurement.
 * @param {Record<string, any>} props
 * @param {MeasurementGroup|undefined} group  its group, whose colour stands in for a missing stroke
 * @returns {string}
 */
function styleXml(props, group) {
    const stroke = rgbOf(props.stroke) ? props.stroke : (rgbOf(group?.color) ? group?.color : DEFAULT_STROKE);
    const lineColour = kmlColour(stroke, props['stroke-opacity'], DEFAULT_STROKE);
    const width = isNumber(props['stroke-width']) && props['stroke-width'] > 0 ? props['stroke-width'] : 2;
    const fillOpacity = isNumber(props['fill-opacity']) ? props['fill-opacity'] : DEFAULT_FILL_OPACITY;
    const fillColour = kmlColour(rgbOf(props.fill) ? props.fill : stroke, fillOpacity, stroke);
    return '<Style>'
        + `<IconStyle><color>${lineColour}</color></IconStyle>`
        + `<LineStyle><color>${lineColour}</color><width>${plainNumber(width, 2)}</width></LineStyle>`
        + `<PolyStyle><color>${fillColour}</color><fill>${fillOpacity > 0 ? 1 : 0}</fill><outline>1</outline></PolyStyle>`
        + '</Style>';
}

/**
 * Positions as KML writes them: `lon,lat[,z]`, whitespace between.
 * @param {any[]} positions
 * @param {number|null} [z]
 * @returns {string}
 */
function coordinatesXml(positions, z = null) {
    return (positions ?? [])
        .filter(p => Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]))
        .map(p => [plainNumber(p[0], 9), plainNumber(p[1], 9), ...(z === null ? [] : [plainNumber(z, 4)])].join(','))
        .join(' ');
}

/**
 * @param {{ type: string, coordinates: any }} part
 * @param {number|null} elevation  of a point, metres
 * @returns {string}
 */
function partXml(part, elevation) {
    if (part.type === 'Point') {
        const mode = elevation === null ? '' : '<altitudeMode>absolute</altitudeMode>';
        return `<Point>${mode}<coordinates>${coordinatesXml([part.coordinates], elevation)}</coordinates></Point>`;
    }
    if (part.type === 'LineString') {
        return `<LineString><tessellate>1</tessellate><coordinates>${coordinatesXml(part.coordinates)}</coordinates></LineString>`;
    }
    const [outer, ...holes] = part.coordinates ?? [];
    const ring = (/** @type {any[]} */ r) => `<LinearRing><coordinates>${coordinatesXml(r)}</coordinates></LinearRing>`;
    return '<Polygon><tessellate>1</tessellate>'
        + `<outerBoundaryIs>${ring(outer ?? [])}</outerBoundaryIs>`
        + holes.map(h => `<innerBoundaryIs>${ring(h)}</innerBoundaryIs>`).join('')
        + '</Polygon>';
}

/**
 * A Placemark for a feature. A feature with no geometry (or none a KML can draw) is a Placemark without one, which KML
 * allows, so that the file holds every measurement of the GeoJSON export.
 * @param {Record<string, any>} feature  a GeoJSON feature
 * @param {Map<string, MeasurementGroup>} groups
 * @returns {string}
 */
function placemarkXml(feature, groups) {
    const props = feature?.properties && typeof feature.properties === 'object' ? feature.properties : {};
    const parts = simpleGeometries(feature?.geometry);

    const type = typeof props.measurementType === 'string' && props.measurementType ? props.measurementType : 'unknown';
    const group = props.groupId === undefined || props.groupId === null ? undefined : groups.get(String(props.groupId));
    const value = measurementValue(props);
    const elevation = isNumber(props.elevation) ? props.elevation : null;

    const data = [['type', type]];
    if (group?.name) data.push(['group', group.name]);
    if (value) {
        data.push(['value', value.number === null ? value.text : plainNumber(value.number, 6)]);
        if (value.unit) data.push(['unit', value.unit]);
    }

    const geometries = parts.map(p => partXml(p, p.type === 'Point' ? elevation : null));
    let geometry = '';
    if (geometries.length === 1 && feature.geometry.type === parts[0].type) geometry = geometries[0];
    else if (geometries.length) geometry = `<MultiGeometry>${geometries.join('')}</MultiGeometry>`;
    const description = typeof props.description === 'string' && props.description.trim()
        ? `<description>${xmlEscape(htmlText(props.description))}</description>` : '';

    return '<Placemark>'
        + `<name>${xmlEscape(measurementName(props) || type)}</name>`
        + description
        + styleXml(props, group)
        + `<ExtendedData>${data.map(([k, v]) => `<Data name="${k}"><value>${xmlEscape(v)}</value></Data>`).join('')}</ExtendedData>`
        + geometry
        + '</Placemark>';
}

/**
 * The measurements as a KML document. A group that has measurements is a Folder; the measurements of no group (or of
 * a group the list does not know) stand beside the folders.
 * @param {{ features?: any[] }|null|undefined} geojson  the FeatureCollection of the export
 * @param {{ groups?: MeasurementGroup[] }} [options]
 * @returns {string}
 */
export function measurementsToKml(geojson, { groups = [] } = {}) {
    const byId = groupsById(groups);
    /** @type {Map<string, string[]>} */
    const folders = new Map();
    /** @type {string[]} */
    const loose = [];

    for (const feature of geojson?.features ?? []) {
        if (!feature || typeof feature !== 'object') continue;
        const xml = placemarkXml(feature, byId);
        const id = feature.properties?.groupId;
        const key = id === undefined || id === null ? null : String(id);
        if (key !== null && byId.has(key)) {
            if (!folders.has(key)) folders.set(key, []);
            folders.get(key)?.push(xml);
        } else {
            loose.push(xml);
        }
    }

    const folderXml = [...byId.entries()]
        .filter(([id]) => folders.has(id))
        .map(([id, g]) => `<Folder><name>${xmlEscape(g.name || id)}</name>${folders.get(id)?.join('')}</Folder>`);

    return '<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Measurements</name>'
        + folderXml.join('') + loose.join('')
        + '</Document></kml>\n';
}
