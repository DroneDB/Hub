// @ts-check
/**
 * The definition proj4 is given for a CRS, read as text: the horizontal part of a compound CRS, a proj string for a
 * geocentric one, the definition of a UTM code, and none for a local (engineering) CRS, which has no place on the Earth.
 * It imports no proj4, so the code that only asks whether a CRS can be placed (the menu and the panels of a dataset) does
 * not load proj4 and the map libraries with it; crsProjection, which turns the definition into a projection, reads it here.
 */
import { wktNode } from '@/libs/map/wktText';

/**
 * The proj4 definition of a UTM zone of WGS84, from the code of its CRS, or null when the text is
 * not one: EPSG:326xx (north), EPSG:327xx (south) or "WGS84 UTM 15N" (what ODM writes).
 * @param {string} crs
 * @returns {string | null}
 */
export function utmDefinition(crs) {
    const text = crs.trim();
    const epsg = /^EPSG:(326|327)(\d{2})$/i.exec(text);
    const odm = /^WGS ?84 UTM (\d{1,2})([NS])$/i.exec(text);
    if (!epsg && !odm) return null;
    const zone = Number(epsg ? epsg[2] : odm?.[1]);
    const south = epsg ? epsg[1] === '327' : odm?.[2].toUpperCase() === 'S';
    if (zone < 1 || zone > 60) return null;
    return `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
}

/** The geocentric CRS of WGS84 (EPSG:4978) as proj4 takes it. */
const WGS84_GEOCENTRIC = '+proj=geocent +datum=WGS84 +units=m +no_defs';

// The WKT 1 and WKT 2 keywords of a CRS that can be the horizontal part of a compound one
const HORIZONTAL_KEYWORDS = new Set(['PROJCS', 'PROJCRS', 'PROJECTEDCRS', 'GEOGCS', 'GEOGCRS', 'GEOGRAPHICCRS', 'GEODCRS', 'GEODETICCRS']);
export const COMPOUND_KEYWORDS = new Set(['COMPD_CS', 'COMPOUNDCRS']);
// An engineering (local) CRS has no place on the Earth: proj4 reads it as the identity, which it then treats
// as radians, so its coordinates would be turned into degrees
const LOCAL_KEYWORDS = new Set(['LOCAL_CS', 'ENGCRS', 'ENGINEERINGCRS']);

/**
 * The proj4 definition of a geocentric WKT (WKT 1 GEOCCS, or a WKT 2 geodetic CRS with a Cartesian
 * coordinate system), from its ellipsoid; null for any other WKT node.
 * @param {string} text
 * @param {{ keyword: string, members: string[] }} node
 * @returns {string | null}
 */
function geocentricDefinition(text, node) {
    const geocentric = node.keyword === 'GEOCCS'
        || ((node.keyword === 'GEODCRS' || node.keyword === 'GEODETICCRS') && node.members.some(m => /^CS\s*\[\s*Cartesian/i.test(m)));
    if (!geocentric) return null;
    const ellipsoid = /(?:SPHEROID|ELLIPSOID)\s*\[\s*"[^"]*"\s*,\s*([-+\d.eE]+)\s*,\s*([-+\d.eE]+)/i.exec(text);
    if (!ellipsoid) return WGS84_GEOCENTRIC;
    const a = Number(ellipsoid[1]);
    const rf = Number(ellipsoid[2]);
    if (!(a > 0) || !Number.isFinite(rf)) return null;
    // An inverse flattening of 0 is a sphere
    return `+proj=geocent +a=${a} ${rf > 0 ? `+rf=${rf}` : `+b=${a}`} +units=m +no_defs`;
}

/**
 * The definition proj4 is given for a CRS: the definition of a UTM code (utmDefinition), the horizontal
 * CRS of a compound one (WKT 1 COMPD_CS, WKT 2 COMPOUNDCRS), a proj string for a geocentric CRS, or
 * the text as it is. Null for a compound CRS with no horizontal part and for a local (engineering) CRS,
 * which cannot be placed on the Earth.
 * @param {string} crs  an EPSG code, a proj string or WKT
 * @returns {string | null}
 */
export function horizontalDefinition(crs) {
    const text = crs.trim();
    if (/^EPSG:4978$/i.test(text)) return WGS84_GEOCENTRIC;
    const utm = utmDefinition(text);
    if (utm) return utm;
    const node = wktNode(text);
    if (!node) return /\+proj=identity\b/.test(text) ? null : text;
    if (LOCAL_KEYWORDS.has(node.keyword)) return null;
    if (COMPOUND_KEYWORDS.has(node.keyword)) {
        const horizontal = node.members.find(m => HORIZONTAL_KEYWORDS.has(wktNode(m)?.keyword ?? ''));
        return horizontal ? horizontalDefinition(horizontal) : null;
    }
    return geocentricDefinition(text, node) ?? text;
}

/**
 * Whether a definition horizontalDefinition gives is geocentric (its x, y, z are transformed together).
 * @param {string} definition
 */
export const isGeocentricDefinition = definition => /\+proj=geocent\b/.test(definition);
