// @ts-check
/**
 * The coordinate system the Hub gives the E and N of a point in: the one of a reference raster when the browser
 * converts it exactly, else the WGS 84 UTM zone of the location. proj4 is exact for a projected CRS on WGS 84 or
 * GRS 1980 only when it knows the shift of the datum to WGS 84, and a CRS can have a scale that is no ground scale
 * (Web Mercator), so a raster CRS is used after these checks and never on trust.
 *
 * The UTM zone is the one of the longitude (a zone is 6 degrees wide, zone 1 starts at 180 W) with the hemisphere of
 * the latitude. The wider zones of Norway (32V) and Svalbard are not applied: their grid is the same UTM grid,
 * extended, and the zone of the longitude stays a valid UTM CRS there.
 */
import { horizontalDefinition, horizontalProjectionOf, wgs84ToCrs, linearUnitOf, utmDefinition, wktIdentity, LINEAR_UNITS } from '@/libs/map/crsProjection';
import { wktNode } from '@/libs/map/wktText';
import { lonLatLength, normaliseLon } from '@/libs/map/geodesicCore';

/** @typedef {import('@/libs/map/linearUnits').LinearUnit} LinearUnit */

/**
 * Why a CRS of a raster is not used: its definition cannot be read, it is not projected, its ellipsoid is not WGS 84 or
 * GRS 1980, its datum is one the browser cannot convert, or its scale is not the ground scale at the location.
 * @typedef {'unreadable' | 'geographic' | 'ellipsoid' | 'datum' | 'scale'} NotUsedReason
 */

/** @typedef {{ name: string | null, epsg: number | null, reason: NotUsedReason }} NotUsedCrs */

/**
 * @typedef {object} SurveyCrs
 * @property {'raster' | 'utm' | 'none'} kind  none: the location has no UTM zone and the raster CRS is not usable
 * @property {string | null} definition  what proj4 is given; null for none
 * @property {string | null} name
 * @property {number | null} epsg
 * @property {string} label  EPSG:code, else the name; empty for none
 * @property {Readonly<LinearUnit>} unit  of the E and N that project gives
 * @property {((lon: number, lat: number) => number[]) | undefined} project  [x, y] in unit; absent for none
 * @property {NotUsedCrs | null} notUsed  the CRS of the raster, when it was given and rejected
 */

// The ellipsoids whose coordinates the browser converts exactly: the semi-major axis and the inverse flattening of
// WGS 84 and of GRS 1980, and how far a definition may be from them (a writer rounds)
const SEMI_MAJOR_AXIS = 6378137;
const INVERSE_FLATTENINGS = [298.257223563, 298.257222101];
const AXIS_TOLERANCE = 0.01;
const FLATTENING_TOLERANCE = 1e-5;

// The datums proj4 does not know a shift to WGS 84 for, though their ellipsoid is WGS 84 or GRS 1980: the EPSG code of
// each datum and its name as WKT 1 and WKT 2 write it, in letters and digits only
const UNCONVERTED_DATUMS = [
    { code: 6756, names: ['vietnam2000'] },
    { code: 6141, names: ['israel1993'] },
    { code: 1144, names: ['ig0512intermediatedatum'] },
    { code: 6319, names: ['kuwaitutility'] },
    { code: 6318, names: ['nationalgeodeticnetwork', 'nationalgeodeticnetworkkuwait'] },
    { code: 1112, names: ['cyprusgeodeticreferencesystem1993'] },
    { code: 6750, names: ['st87ouvea'] }
];

// How far east and north the scale is tested, and how far the projected distance may be from the ground one
const STEP_METRES = 10;
const SCALE_TOLERANCE = 0.01;
// Metres in a degree of latitude (the test needs the order of magnitude only)
const METRES_PER_DEGREE = 111_000;

// UTM covers the latitudes from 80 S to 84 N
const UTM_SOUTH_LIMIT = -80;
const UTM_NORTH_LIMIT = 84;

/**
 * @param {string} name
 * @returns {string} the name in lower case letters and digits only
 */
const plainName = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The first node, depth first, of a WKT text that has one of the keywords.
 * @param {string} text
 * @param {Set<string>} keywords
 * @returns {string | null} the text of the node
 */
function findNode(text, keywords) {
    const node = wktNode(text);
    if (!node) return null;
    if (keywords.has(node.keyword)) return text;
    for (const member of node.members) {
        const found = findNode(member, keywords);
        if (found) return found;
    }
    return null;
}

const DATUM_KEYWORDS = new Set(['DATUM', 'GEODETICDATUM']);
const ELLIPSOID_KEYWORDS = new Set(['SPHEROID', 'ELLIPSOID']);

/**
 * Whether the datum of a horizontal definition is one of UNCONVERTED_DATUMS: by the EPSG code on the datum itself (not
 * the one of the geographic CRS around it), else by its name.
 * @param {string} definition
 * @returns {boolean}
 */
function hasUnconvertedDatum(definition) {
    const datum = findNode(definition, DATUM_KEYWORDS);
    const identity = datum ? wktIdentity(datum) : null;
    if (!identity) return false;
    const name = identity.name ? plainName(identity.name) : '';
    return UNCONVERTED_DATUMS.some(d => d.code === identity.epsg || d.names.includes(name));
}

/**
 * Whether the ellipsoid of a definition is WGS 84 or GRS 1980. A WKT states it; a proj string has none, and what proj4
 * made of it is read.
 * @param {string} definition
 * @param {any} projection  the projection proj4 made of the definition
 * @returns {boolean}
 */
function hasConvertedEllipsoid(definition, projection) {
    const ellipsoid = findNode(definition, ELLIPSOID_KEYWORDS);
    const members = ellipsoid ? wktNode(ellipsoid)?.members ?? [] : [];
    const axis = ellipsoid ? Number(members[1]) : Number(projection.a);
    const flattening = ellipsoid ? Number(members[2]) : Number(projection.rf);
    return Math.abs(axis - SEMI_MAJOR_AXIS) < AXIS_TOLERANCE
        && INVERSE_FLATTENINGS.some(rf => Math.abs(flattening - rf) < FLATTENING_TOLERANCE);
}

/**
 * Whether a short step east and a short step north from a location are as long in the CRS as on the ellipsoid, within
 * SCALE_TOLERANCE.
 * @param {(lon: number, lat: number) => number[]} project
 * @param {Readonly<LinearUnit>} unit
 * @param {number[]} lonLat
 * @returns {boolean}
 */
function hasGroundScale(project, unit, lonLat) {
    const [lon, lat] = lonLat;
    const eastStep = STEP_METRES / (METRES_PER_DEGREE * Math.max(Math.cos(lat * Math.PI / 180), 0.01));
    // North of the pole is no latitude: step south from the last tenth of a degree
    const northStep = (lat > 89.9 ? -1 : 1) * STEP_METRES / METRES_PER_DEGREE;
    const origin = project(lon, lat);
    return [[lon + eastStep, lat], [lon, lat + northStep]].every(end => {
        const ground = lonLatLength([[lon, lat], end]);
        const there = project(end[0], end[1]);
        const projected = Math.hypot(there[0] - origin[0], there[1] - origin[1]) * unit.metresPerUnit;
        return Number.isFinite(projected) && ground > 0 && Math.abs(projected / ground - 1) <= SCALE_TOLERANCE;
    });
}

/**
 * The name and the EPSG code a CRS text states: the WKT of its horizontal part, else the code of a "EPSG:nnnn" text.
 * @param {string} text  what the entry carries
 * @param {string} definition  its horizontal part
 * @returns {{ name: string | null, epsg: number | null }}
 */
function identityOf(text, definition) {
    const identity = wktIdentity(definition);
    if (identity) return identity;
    const code = /^EPSG:(\d+)$/i.exec(text.trim());
    return { name: null, epsg: code ? Number(code[1]) : null };
}

/** @param {string | null} name @param {number | null} epsg */
const labelOf = (name, epsg) => epsg !== null ? `EPSG:${epsg}` : (name ?? 'Unnamed CRS');

/**
 * The CRS of a raster as a survey CRS, or the reason it is not one.
 * @param {string} text  an EPSG code, a proj string or WKT
 * @param {number[]} lonLat
 * @returns {SurveyCrs | NotUsedCrs}
 */
function rasterCrs(text, lonLat) {
    const definition = horizontalDefinition(text);
    const projection = horizontalProjectionOf(text);
    // A definition with no horizontal part (a local CRS) is still named by what it states
    const identity = identityOf(text, definition ?? text);
    /** @param {NotUsedReason} reason @returns {NotUsedCrs} */
    const rejected = reason => ({ ...identity, reason });
    if (!definition || !projection) return rejected('unreadable');
    if (projection.projName === 'longlat' || projection.projName === 'geocent') return rejected('geographic');
    if (!hasConvertedEllipsoid(definition, projection)) return rejected('ellipsoid');
    if (hasUnconvertedDatum(definition)) return rejected('datum');
    const toCrs = wgs84ToCrs(text);
    if (!toCrs) return rejected('unreadable');
    /** @type {(lon: number, lat: number) => number[]} */
    const project = (lon, lat) => toCrs(lon, lat).slice(0, 2);
    const unit = linearUnitOf(text);
    if (!hasGroundScale(project, unit, lonLat)) return rejected('scale');
    return {
        kind: 'raster', definition, ...identity, label: labelOf(identity.name, identity.epsg), unit, project, notUsed: null
    };
}

/**
 * The WGS 84 UTM zone of a location: its EPSG code and its name, or null for a latitude UTM does not cover.
 * @param {number[]} lonLat
 * @returns {{ epsg: number, name: string } | null}
 */
function utmZoneOf(lonLat) {
    const [lon, lat] = lonLat;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < UTM_SOUTH_LIMIT || lat > UTM_NORTH_LIMIT) return null;
    const zone = Math.min(60, Math.floor((normaliseLon(lon) + 180) / 6) + 1);
    const south = lat < 0;
    return { epsg: (south ? 32700 : 32600) + zone, name: `WGS 84 / UTM zone ${zone}${south ? 'S' : 'N'}` };
}

/**
 * The WGS 84 UTM zone of a location as a survey CRS (kind none when it has no zone).
 * @param {number[]} lonLat  [longitude, latitude]
 * @param {NotUsedCrs | null} [notUsed]
 * @returns {SurveyCrs}
 */
export function utmCrsOf(lonLat, notUsed = null) {
    const zone = utmZoneOf(lonLat);
    const definition = zone ? utmDefinition(`EPSG:${zone.epsg}`) : null;
    const toCrs = zone ? wgs84ToCrs(`EPSG:${zone.epsg}`) : null;
    if (!zone || !definition || !toCrs) {
        return { kind: 'none', definition: null, name: null, epsg: null, label: '', unit: LINEAR_UNITS.METRE, project: undefined, notUsed };
    }
    return {
        kind: 'utm',
        definition,
        name: zone.name,
        epsg: zone.epsg,
        label: labelOf(zone.name, zone.epsg),
        unit: LINEAR_UNITS.METRE,
        project: (lon, lat) => toCrs(lon, lat).slice(0, 2),
        notUsed
    };
}

/**
 * The survey CRS at a location: the CRS of the reference raster when the browser converts it exactly, else the WGS 84
 * UTM zone of the location (kind none when UTM does not cover it). `notUsed` names the raster CRS that was given and
 * rejected.
 * @param {string | null | undefined} wkt  the projection of the reference raster; none for no raster
 * @param {number[]} lonLat  [longitude, latitude]
 * @returns {SurveyCrs}
 */
export function surveyCrsOf(wkt, lonLat) {
    if (typeof wkt !== 'string' || !wkt.trim()) return utmCrsOf(lonLat);
    const raster = rasterCrs(wkt, lonLat);
    return 'kind' in raster ? raster : utmCrsOf(lonLat, raster);
}

// What each reason says of the CRS that is not used
const REASON_TEXTS = {
    unreadable: 'the browser cannot read its definition',
    geographic: 'it is not a projected CRS',
    ellipsoid: 'the browser cannot convert its datum exactly',
    datum: 'the browser does not know the shift of its datum to WGS 84',
    scale: 'its scale is not the ground scale here'
};

/**
 * One sentence that names the CRS that is not used and why, and, when the survey CRS is given, the CRS the coordinates
 * are in instead.
 * @param {NotUsedCrs} notUsed
 * @param {SurveyCrs} [crs]  the survey CRS that was used instead
 * @returns {string}
 */
export function notUsedText(notUsed, crs) {
    const name = notUsed.name ?? 'The coordinate system of the raster';
    const named = notUsed.epsg !== null ? `${name} (EPSG:${notUsed.epsg})` : name;
    const instead = !crs ? '' : crs.kind === 'none' ? ' There is no UTM zone here, so there are no E and N.' : ` Coordinates are in ${crs.name}.`;
    return `${named} is not used: ${REASON_TEXTS[notUsed.reason]}.${instead}`;
}

/**
 * The CRS as a part of a file name: EPSG<code>, else its name (raw: a caller makes it safe for a file name), else
 * unknown-crs.
 * @param {Pick<SurveyCrs, 'name' | 'epsg'>} crs
 * @returns {string}
 */
export function crsFileLabel(crs) {
    if (crs.epsg !== null) return `EPSG${crs.epsg}`;
    return crs.name || 'unknown-crs';
}
