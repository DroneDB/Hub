/**
 * Utility functions for handling properties from geo features
 */
import ddb from 'ddb';
import { getTypeDisplayName } from '@/libs/entryTypes';
import { bytesToSize, formatTimeAgo } from '@/libs/utils';
import { formatGroundResolution } from '@/libs/groundResolution';
import { fixedLengthParts, formatBytes, formatDateTime, formatNumber, formatSpeed, joinNumberTexts, UNKNOWN } from '@/libs/format';
import { visibilityLabel } from '@/libs/visibility';
import { Licenses } from '@/libs/licenses';
import { VIEWS_KEY } from '@/libs/views/viewStore';
import { REPORTS_KEY } from '@/libs/reports/reportStore';
import { warningWordsOf } from '@/libs/build/buildWarnings';
import { copcCrsOf, crsLabel, streamedInText } from '@/libs/build/pointCloudCrs';
import { wktIdentity } from '@/libs/map/wktText';
import { isPointCloudLocated } from '@/libs/map/pointCloudLocation';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import { altitudeKindLabel, formatVideoDuration, isVideoType, telemetryLabel } from '@/libs/videoProperties';

// Meta keys that hold app data (saved map views and report definitions are raw JSON), not something
// to show users. A Registry that has not been updated still sends them in the dataset's properties.
export const HIDDEN_META_KEYS = [VIEWS_KEY, REPORTS_KEY];

/** The meta of an entry without the keys that are not for users to read. */
export function visibleMeta(meta) {
    return Object.fromEntries(Object.entries(meta ?? {}).filter(([key]) => !HIDDEN_META_KEYS.includes(key)));
}

/**
 * Extracts the best display name from a feature's properties, checking various property names
 * and handling localization
 * @param {Object} properties - The properties object from a feature
 * @param {string} defaultValue - The default value to return if no suitable property is found
 * @returns {string} The best display name for the feature
 */
export function extractFeatureDisplayName(properties, defaultValue = 'Unknown feature') {
    if (!properties) return defaultValue;

    // Check for a name or label property in current language if available
    const userLang = navigator.language || navigator.userLanguage;
    const langPrefix = userLang.split('-')[0].toLowerCase();

    // 1. Localized name (name:en, name:it, etc.)
    if (properties[`name:${langPrefix}`]) {
        return properties[`name:${langPrefix}`];
    }

    // 2. Generic name/label/title
    if (properties.name) return properties.name;
    if (properties.Name) return properties.Name;
    if (properties.label) return properties.label;
    if (properties.Label) return properties.Label;
    if (properties.title) return properties.title;

    // 3. Special display or tooltip properties
    if (properties.displayValue) return properties.displayValue;
    if (properties.tooltipText) return properties.tooltipText;

    // 4. ID as a last resort
    if (properties.id) return `ID: ${properties.id}`;

    // Fallback to default
    return defaultValue;
}

/**
 * What a map tooltip says of a feature without a name: the CAD layer it is drawn on (the `Layer`
 * field GDAL gives the entities of a DXF or DWG drawing) and the file it comes from, or what of the
 * two is known.
 * @param {Record<string, any> | null | undefined} properties  the properties of the feature
 * @param {string} [fileName]  the name of the file of its map layer
 * @returns {string}
 */
export function unnamedFeatureLabel(properties, fileName = '') {
    const cadLayer = properties && typeof properties.Layer === 'string' ? properties.Layer.trim() : '';
    if (cadLayer && fileName) return `${cadLayer} (${fileName})`;
    return cadLayer || fileName || 'Unknown layer';
}

/**
 * Check if an entry is a directory
 * @param {Object} entry - The entry object
 * @returns {boolean}
 */
export function isDirectory(entry) {
    return ddb.entry.isDirectory(entry);
}

/**
 * Get human-readable file type name
 * @param {number} type - The entry type code
 * @returns {string}
 */
export function getFileTypeName(type) {
    return getTypeDisplayName(type);
}

/**
 * Format file size for display (-- for directories/missing)
 * @param {Object} entry - The entry object
 * @returns {string}
 */
export function getFileSizeDisplay(entry) {
    if (isDirectory(entry)) return '--';
    if (!entry.size) return '--';
    return bytesToSize(entry.size);
}

/**
 * The modification time as every date is written (formatDateTime, with seconds), or "Unknown"
 * @param {number} mtime - Unix timestamp (seconds)
 * @returns {string}
 */
export function formatModifiedDate(mtime) {
    return formatDateTime(mtime ? mtime * 1000 : null, { placeholder: UNKNOWN, seconds: true });
}

/**
 * How long ago an entry was modified, e.g. "2 minutes ago"
 * @param {number} mtime - Unix timestamp (seconds)
 * @returns {string} empty when there is no timestamp
 */
export function formatModifiedTimeAgo(mtime) {
    return mtime ? formatTimeAgo(mtime * 1000) : '';
}

/**
 * Whether the properties show an altitude for these coordinates: a third value that is a number other than 0. The point
 * of a raster, a point cloud or a drawing is the centre of its footprint, at 0, and has none (the photo viewer leaves it
 * out for the same reason). The Altitude row and the copy of the coordinates both follow it.
 * @param {number[]} coords
 */
const hasAltitude = coords => typeof coords[2] === 'number' && coords[2] !== 0;

/**
 * The coordinates of a point_geom to paste elsewhere: "latitude, longitude" or
 * "latitude, longitude, altitude" (altitude with two decimals) when the properties show one (hasAltitude). Latitude
 * comes first, as Google Maps and the OpenStreetMap search read a pasted pair; the row shows GeoJSON order.
 * @param {Object} pointGeom - The point_geom object
 * @returns {string|null}
 */
export function pointCoordinatesText(pointGeom) {
    const coords = pointLonLat(pointGeom);
    if (!coords) return null;
    const parts = [coords[1], coords[0]];
    if (hasAltitude(coords)) parts.push(coords[2].toFixed(2));
    return parts.join(', ');
}

// The decimals of a longitude or a latitude (about 1 mm)
const COORDINATE_DECIMALS = 8;

/**
 * Format coordinates from point_geom geometry: "EPSG:4326 lon, lat". Both are numbers of the browser's locale
 * (libs/format.js) without group separators, joined by joinNumberTexts: a comma-decimal locale separates them with
 * "; " ("9,1234; 45,678"). They keep up to 8 decimals. The altitude is a row of its own (formatAltitude).
 * @param {Object} pointGeom - The point_geom object
 * @returns {string|null}
 */
function formatCoordinates(pointGeom) {
    const coords = pointLonLat(pointGeom);
    if (!coords) return null;
    const crsName = pointGeom.crs && pointGeom.crs.properties && pointGeom.crs.properties.name;
    // No group separators: a projected coordinate would read as several numbers
    const plain = { trim: true, grouping: false };
    const parts = [formatNumber(coords[0], COORDINATE_DECIMALS, plain), formatNumber(coords[1], COORDINATE_DECIMALS, plain)];
    return (crsName ? crsName + ' ' : '') + joinNumberTexts(parts);
}

/**
 * The altitude of a point_geom in the user's units, with 2 decimals ("198.61 m", "651.61 ft"), or null for a 2D point
 * and for an altitude of 0 (hasAltitude).
 * @param {Object} pointGeom - The point_geom object
 * @param {string} [units] - 'metric' or 'imperial'
 * @returns {string|null}
 */
function formatAltitude(pointGeom, units) {
    const coords = pointLonLat(pointGeom);
    return coords && hasAltitude(coords) ? fixedLengthParts(coords[2], units).text : null;
}

// EPSG and ESRI codes ("EPSG:32633", "ESRI:102100", the "EPSG::4326" of an OGC URN).
// epsg.io serves both authorities at https://epsg.io/<code>; the prefixed form is a 404.
const CRS_CODE_RE = /\b(EPSG|ESRI)::?(\d+)\b/gi;

/**
 * Splits a text into parts, where each EPSG or ESRI code is a part with the
 * epsg.io page that describes it. Text without a code is one part without href.
 * A code in parentheses ("WGS 84 / UTM zone 17N (EPSG:32617)") has them in its part (`before` and `after`): the
 * table shows the part as one run that does not break, with its info button after it, so the closing parenthesis
 * never goes to a line of its own.
 * @param {string} text
 * @returns {{ text: string, href?: string, before?: string, after?: string }[]}
 */
export function linkCrsCodes(text) {
    if (typeof text !== 'string' || !text) return [{ text: text ?? '' }];
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(CRS_CODE_RE)) {
        const end = m.index + m[0].length;
        const enclosed = m.index > last && text[m.index - 1] === '(' && text[end] === ')';
        const start = enclosed ? m.index - 1 : m.index;
        if (start > last) parts.push({ text: text.slice(last, start) });
        parts.push(enclosed
            ? { text: m[0], href: `https://epsg.io/${m[2]}`, before: '(', after: ')' }
            : { text: m[0], href: `https://epsg.io/${m[2]}` });
        last = enclosed ? end + 1 : end;
    }
    if (last < text.length) parts.push({ text: text.slice(last) });
    return parts;
}

/**
 * The values the properties table copies, by row key: the size row copies the
 * file hash, the coordinates row the latitude, longitude (and altitude).
 * @param {Object} file - The file object with entry property
 * @returns {Object<string, { text: string, label: string }>}
 */
export function buildCopyableValues(file) {
    const entry = file && file.entry;
    if (!entry) return {};
    const values = {};
    if (entry.hash) values.size = { text: entry.hash, label: 'hash' };
    const coordinates = pointCoordinatesText(entry.point_geom);
    if (coordinates) {
        const altitude = hasAltitude(pointLonLat(entry.point_geom)) ? ', altitude' : '';
        values.coordinates = { text: coordinates, label: `latitude, longitude${altitude}` };
    }
    return values;
}

/**
 * The notes shown under the values of the rows of a file's properties table:
 * { rowKey: text }. The modified row shows how long ago that was.
 * @param {Object} file - The file object with entry property
 * @returns {Object}
 */
export function buildRowNotes(file) {
    const entry = file && file.entry;
    if (!entry || !entry.mtime) return {};
    return { modified: formatModifiedTimeAgo(entry.mtime) };
}

/**
 * Build the complete properties object for display (same logic as DetailPanel)
 * @param {Object} file - The file object with entry property
 * @returns {Object|null}
 */
/**
 * Readable origin of a CAD drawing's coordinate system, from the
 * properties.vector.crs that DroneDB records at index time. Returns null for
 * entries without that information (non-CAD vectors, other types). `forDialog` leaves out
 * the pointer to Tools › Set Coordinate System, which the Set Coordinate System dialog is.
 */
export function formatCadCrs(entry, { forDialog = false } = {}) {
    const vector = entry && entry.properties && entry.properties.vector;
    const crs = vector && vector.crs;
    if (!crs || !crs.source) return null;
    const units = vector.units ? `, units: ${vector.units}` : '';
    switch (crs.source) {
        case 'prj':
            return crs.label === 'local'
                ? `None: local drawing coordinates, set by the .prj file${units}`
                : `${crs.label} (from the .prj file)`;
        case 'geodata':
            return `${crs.label} (stored in the drawing)`;
        case 'layer':
            return crs.label || 'From the file';
        case 'lonlat':
            return forDialog
                ? 'WGS84 (EPSG:4326), assumed: the file has no coordinate system'
                : 'WGS84 (EPSG:4326), assumed: the file has no coordinate system. Change it with Tools › Set Coordinate System';
        case 'none':
            return forDialog
                ? `None: local drawing coordinates${units}`
                : `None: local drawing coordinates${units}. Place it on the map with Tools › Set Coordinate System`;
        default:
            return null;
    }
}

// What a point cloud's coordinate system is called when libddb read no name for it: the kind it recorded (`crsStatus`).
// An ignored one (implausible) is said by the warning row.
const CLOUD_CRS_KINDS = Object.freeze({
    projected: 'Projected',
    geographic: 'Geographic: longitude and latitude',
    geocentric: 'Geocentric: X, Y, Z from the centre of the Earth',
    local: 'None: a local coordinate system, with no position on the Earth',
    none: 'None: the file states no coordinate system'
});

// The kinds of CRS whose WKT names a place on the Earth: a local or missing one has nothing to name, and an ignored
// one is not the CRS of the cloud
const NAMEABLE_KINDS = new Set([undefined, 'projected', 'geographic', 'geocentric']);

/**
 * The coordinate system of a point cloud as people read it: the name and EPSG code of the CRS of the FILE as libddb
 * read them ("WGS 84 / UTM zone 17N (EPSG:32617)"). They are those of the COPC artifact (`crs`) when the COPC was not
 * built in another CRS, and else (a cloud not built yet, an older build, or a COPC built in UTM from a file in
 * longitude and latitude, which the "Streamed in" row says) those the WKT of the file states (`projection`). Without
 * a name or a code in it (an unnamed CRS) the kind libddb recorded stands for it. Null when there is nothing to say:
 * no kind recorded, or an ignored CRS (the warning row says that).
 * @param {any} entry
 * @returns {string | null}
 */
export function formatPointCloudCrs(entry) {
    const crs = copcCrsOf(entry);
    if (crs && !crs.transformed) return crsLabel(crs);
    const kind = entry?.properties?.crsStatus;
    const stated = NAMEABLE_KINDS.has(kind) ? wktIdentity(entry?.properties?.projection) : null;
    return (stated && crsLabel(stated)) ?? CLOUD_CRS_KINDS[kind] ?? null;
}

// The Properties of a point cloud with no place on the Earth (isPointCloudLocated): why the map cannot show it
const POINT_CLOUD_NO_LOCATION = 'None: the point cloud has no location, so it cannot be placed on the map';

/**
 * The properties of the dataset's own entry as people read them: its name, tagline, visibility as a label,
 * license by name, how many entries it holds, its size and when it was changed. The ids of the metadata rows, their
 * epoch times and the visibility as a number are in the raw view (`raw`), not here.
 * @param {Object} entry - The dataset's root entry
 * @param {number|string|Date|null} [created] - When the dataset was created (the Registry's creationDate, not in the entry)
 * @returns {Object}
 */
function buildDatasetProperties(entry, created) {
    const props = {};
    const meta = entry.properties?.meta ?? {};
    const text = key => (meta[key]?.data == null ? '' : String(meta[key].data).trim());
    props['name'] = ddb.utils.entryLabel(entry);
    if (text('tagline')) props['tagline'] = text('tagline');
    const visibility = meta.visibility?.data;
    if (visibility != null && visibility !== '') props['visibility'] = visibilityLabel(Number(visibility));
    if (text('license')) props['license'] = Licenses[text('license')]?.name ?? text('license');
    if (typeof entry.properties?.entries === 'number') props['entries'] = formatNumber(entry.properties.entries, 0);
    if (entry.size) props['size'] = formatBytes(entry.size);
    const createdMs = created instanceof Date ? created.getTime() : typeof created === 'string' ? Date.parse(created) : created;
    if (typeof createdMs === 'number' && Number.isFinite(createdMs)) props['created'] = formatDateTime(createdMs, { placeholder: UNKNOWN, seconds: true });
    if (entry.mtime) props['modified'] = formatModifiedDate(entry.mtime);
    if (entry.properties?.readme) props['readme'] = entry.properties.readme;
    return props;
}

/**
 * How a band of a raster is called in its properties: its name (bandNames of buildAllProperties), else the colour
 * interpretation of the file.
 * @param {{ name?: string, colorInterp?: string } | null | undefined} band
 */
export const bandLabel = band => (band && (band.name || band.colorInterp)) || '';

/**
 * The rows of the properties table of a file: its type, path, size, dates, coordinates
 * and entry properties, with lengths, speeds and areas in the user's units. The dataset's own entry has
 * readable rows (buildDatasetProperties), and the raw metadata with `raw`.
 * @param {Object} file - The file object with entry property
 * @param {string} [units] - 'metric' or 'imperial' (the measurement units preference)
 * @param {{ raw?: boolean, created?: number|string|Date|null, bandNames?: string[] }} [options] - raw: the metadata of a
 *   dataset as it is stored (ids, epoch times); created: when the dataset was created (its Created row); bandNames: the
 *   names of the bands of a raster (readBandNames of libs/map/rasterDefaultBands), shown in place of their colour
 *   interpretation
 * @returns {Object|null}
 */
export function buildAllProperties(file, units = 'metric', { raw = false, created = null, bandNames = [] } = {}) {
    if (!file) return null;
    const entry = file.entry;
    if (ddb.entry.isDatasetRoot(entry) && !raw) return buildDatasetProperties(entry, created);
    const props = {};

    props['type'] = getFileTypeName(entry.type);
    props['path'] = entry.path;
    if (!isDirectory(entry) && entry.size) {
        props['size'] = getFileSizeDisplay(entry);
    }
    if (entry.mtime) {
        props['modified'] = formatModifiedDate(entry.mtime);
    }
    const isCloud = entry.type === ddb.entry.type.POINTCLOUD;
    const coordStr = formatCoordinates(entry.point_geom);
    if (isCloud && !isPointCloudLocated(entry)) {
        props['coordinates'] = POINT_CLOUD_NO_LOCATION;
    } else if (coordStr) {
        props['coordinates'] = coordStr;
    }
    const altitude = formatAltitude(entry.point_geom, units);
    if (altitude) {
        props['altitude'] = altitude;
    }
    const cadCrs = formatCadCrs(entry);
    if (cadCrs) {
        props['coordinate system'] = cadCrs;
    }
    const cloudCrs = isCloud ? formatPointCloudCrs(entry) : null;
    if (cloudCrs) {
        props['coordinate system'] = cloudCrs;
    }
    const meta = visibleMeta(entry.properties?.meta);
    if (Object.keys(meta).length) {
        props['metadata'] = meta;
    }

    // Extended properties (exclude meta, and what the Registry adds to the dataset's own entry: permissions, whether it has a cover)
    if (entry.properties) {
        const excluded = ['meta', 'permissions', 'hasThumbnail'];
        for (const key in entry.properties) {
            if (!excluded.includes(key)) {
                props[key] = entry.properties[key];
            }
        }
        formatMeasuredProperties(props, units);
        if (isVideoType(entry.type)) formatVideoProperties(props, units);
        mergeCameraProperties(props);
        // The bands by the names Plant Health gives them (readBandNames), the colour interpretation where none is known
        if (Array.isArray(props.bands) && bandNames.length) props.bands = props.bands.map((band, i) => (bandNames[i] ? { ...band, name: bandNames[i] } : band));
        // A warning libddb tagged with a code is said in words for users, not as the server's setup message (the
        // lines a build wrote are such words: the reason a tool gave, the files it left out); the code itself is not a
        // row
        delete props.warningCode;
        const words = warningWordsOf(entry);
        if (words) props.warning = words;
        // A georaster's resolution in ground units; tidyProperties falls back to its geotransform
        if (entry.properties.geotransform) {
            const resolution = formatGroundResolution(entry.polygon_geom, entry.properties.width, entry.properties.height, units);
            if (resolution) props['resolution'] = resolution;
        }
    }
    // A point cloud whose COPC is built in another CRS than the file says which (the viewers and the map show that one)
    const streamedIn = streamedInText(entry);
    if (streamedIn) props['streamed in'] = streamedIn;

    if (!Object.keys(props).length) return null;
    // A warning is the first row: it says why the rest may not be what the user expects (a coordinate system that
    // was ignored, a file that cannot be read)
    const { warning, ...rest } = props;
    return warning ? { warning, ...rest } : props;
}

// Image properties DroneDB stores in m/s and in metres
const SPEED_PROPERTIES = ['flightSpeed', 'flightSpeed3D', 'flightSpeedX', 'flightSpeedY', 'flightSpeedZ'];
const LENGTH_PROPERTIES = ['gpsXYAccuracy', 'gpsZAccuracy'];

// Shows the speeds and lengths of the properties in the user's units, in place
function formatMeasuredProperties(props, units) {
    for (const key of SPEED_PROPERTIES) {
        if (typeof props[key] === 'number') props[key] = formatSpeed(props[key], units);
    }
    for (const key of LENGTH_PROPERTIES) {
        if (typeof props[key] === 'number') props[key] = fixedLengthParts(props[key], units).text;
    }
}

// The video codecs as people know them; another one is written as libddb names it
const VIDEO_CODECS = Object.freeze({ h264: 'H.264', hevc: 'H.265 (HEVC)' });

/**
 * Turns, in place, the properties of a video into rows people read, after the other properties and in this order:
 * duration, frame rate, codec, resolution, telemetry source, what the altitude is measured from and the height above
 * take-off. A property the video does not have makes no row. Whether it has a cover picture is for the Hub alone.
 * The camera (make, model, angles) and the capture time are written as those of a photo.
 * @param {Object} props
 * @param {string} units
 */
function formatVideoProperties(props, units) {
    const { duration, frameRate, videoCodec, width, height, telemetry, altitudeKind, relativeAltitude } = props;
    for (const key of ['duration', 'frameRate', 'videoCodec', 'width', 'height', 'telemetry', 'altitudeKind', 'relativeAltitude', 'hasCover']) {
        delete props[key];
    }
    const row = (key, value) => { if (value) props[key] = value; };
    row('duration', formatVideoDuration(duration));
    row('frame rate', isNumber(frameRate) ? withUnit(frameRate, ' fps') : '');
    row('codec', VIDEO_CODECS[videoCodec] ?? videoCodec);
    row('resolution', width && height ? formatDimensions(width, height) : '');
    row('telemetry source', telemetryLabel(telemetry));
    row('altitude reference', altitudeKind ? altitudeKindLabel(altitudeKind) : '');
    row('height above take-off', isNumber(relativeAltitude) ? fixedLengthParts(relativeAltitude, units).text : '');

    // libddb says no orientation unless all three angles are known: those that are known are still shown
    if (props.hasCameraOrientation === false && [props.cameraPitch, props.cameraRoll, props.cameraYaw].some(isNumber)) {
        delete props.hasCameraOrientation;
    }
}

// A number of a camera property as the table writes numbers (at most 3 decimals), with its unit
const withUnit = (value, unit) => `${formatNumber(value, 'value', { trim: true })}${unit}`;
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

// How the EXIF reference of a direction is read: T for true north, M for magnetic north
const NORTH_REFS = { T: 'true north', M: 'magnetic north' };

// A direction in degrees with the north it is measured from: "45° (true north)"
function formatDirection(degrees, ref) {
    const north = NORTH_REFS[String(ref ?? '').toUpperCase()];
    return withUnit(degrees, '°') + (north ? ` (${north})` : '');
}

// Angles in degrees one after the other: "-90° / 0° / 45°", "-" for one that is not known
const formatAngles = angles => angles.map(a => (isNumber(a) ? withUnit(a, '°') : '-')).join(' / ');

const sameText = (a, b) => String(a).trim().replace(/\s+/g, ' ').toLowerCase() === String(b).trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Puts together, in place, the properties of a picture that are read together, each with its unit:
 * - make and model are one Camera row ("DJI FC300S"); the sensor libddb names after them is left out, and kept when
 *   it says something else
 * - the focal length in mm, with its 35 mm equivalent in whole mm: "3.422 mm (35 mm equiv.: 20 mm)"
 * - the sensor width and height in mm: "6.16 x 3.465 mm"
 * - the pitch, roll and yaw of the camera: "-90° / 0° / 45°"; a picture without them (libddb then writes
 *   pitch -90 and the rest 0) says "Not recorded", and the flag itself is left out
 * - the heading, pitch and roll of a 360° picture: "45° / 0° / 0°"
 * - the image direction and the track in degrees, with the north they are measured from
 * @param {Object} props
 */
function mergeCameraProperties(props) {
    const { make, model, sensor } = props;
    if (make || model) {
        const makeText = make ? String(make).trim() : '';
        const modelText = model ? String(model).trim() : '';
        // A model that starts with its make ("Canon EOS 5D") is not written after it again
        props.camera = makeText && modelText && !modelText.toLowerCase().startsWith(makeText.toLowerCase())
            ? `${makeText} ${modelText}` : (modelText || makeText);
        delete props.make;
        delete props.model;
        if (sensor && (sameText(sensor, props.camera) || sameText(sensor, `${makeText} ${modelText}`))) delete props.sensor;
    }

    if (isNumber(props.focalLength)) {
        // The 35 mm equivalent is a whole number of mm, as lenses are named
        const equivalent = isNumber(props.focalLength35) && props.focalLength35 > 0 ? ` (35 mm equiv.: ${formatNumber(props.focalLength35, 'count')} mm)` : '';
        props.focalLength = withUnit(props.focalLength, ' mm') + equivalent;
    }
    delete props.focalLength35;

    if (isNumber(props.sensorWidth) && isNumber(props.sensorHeight)) {
        props.sensorSize = `${formatNumber(props.sensorWidth, 'value', { trim: true })} x ${withUnit(props.sensorHeight, ' mm')}`;
        delete props.sensorWidth;
        delete props.sensorHeight;
    } else {
        for (const key of ['sensorWidth', 'sensorHeight']) {
            if (isNumber(props[key])) props[key] = withUnit(props[key], ' mm');
        }
    }

    const angles = ['cameraPitch', 'cameraRoll', 'cameraYaw'];
    if (props.hasCameraOrientation === false) {
        props.cameraAngles = 'Not recorded';
    } else if (angles.some(key => isNumber(props[key]))) {
        props.cameraAngles = formatAngles(angles.map(key => props[key]));
    }
    for (const key of [...angles, 'hasCameraOrientation']) delete props[key];

    const pose = ['poseHeading', 'posePitch', 'poseRoll'];
    if (pose.some(key => isNumber(props[key]))) props.poseAngles = formatAngles(pose.map(key => props[key]));
    for (const key of pose) delete props[key];

    for (const key of ['gpsImgDirection', 'gpsTrack']) {
        if (isNumber(props[key])) props[key] = formatDirection(props[key], props[`${key}Ref`]);
        delete props[`${key}Ref`];
    }
}

/**
 * Width and height in pixels with the megapixels they make: "3581 x 3854 ~ 13.8Mpx" ("13,8Mpx" in a locale that
 * writes a decimal comma). The megapixels always have one decimal ("48.0Mpx"). They are left out when either side
 * is not a positive number.
 * @param {number} width
 * @param {number} height
 * @returns {string}
 */
export function formatDimensions(width, height) {
    const text = `${width} x ${height}`;
    const pixels = Number(width) * Number(height);
    if (!(pixels > 0)) return text;
    return `${text} ~ ${formatNumber(pixels / 1e6, 1)}Mpx`;
}

/**
 * Tidies an object of entry or feature properties for display, in place: a geotransform
 * becomes a resolution (unless buildAllProperties gave one in ground units), width and height one "Dimensions" row, internal fields
 * are dropped and the sensor is upper-cased.
 * @param {Object} props  a copy of the properties (it is changed)
 * @returns {Object} props
 */
export function tidyProperties(props) {
    if (props.geotransform) {
        // Without a footprint the pixel size is only known in the units of the coordinate system
        if (props.resolution === undefined && Array.isArray(props.geotransform) && typeof props.geotransform[1] === 'number') {
            props.resolution = `${Number(props.geotransform[1].toPrecision(3))} per pixel, in coordinate system units`;
        }
        delete props.geotransform;
    }
    if (props.width !== undefined && props.height !== undefined) {
        props['Dimensions'] = formatDimensions(props.width, props.height);
        delete props.width;
        delete props.height;
    }
    delete props.projection;
    // What libddb found of the coordinate system of a point cloud (projected, geographic, ...): the "Streamed in"
    // row and the warning of a coordinate system that was ignored say what matters of it in words
    delete props.crsStatus;
    delete props.focalLength35;
    delete props.orientation;
    if (props.sensor) {
        props.sensor = props.sensor.toUpperCase();
    }
    return props;
}

/** A property key as a label: "focalLength" becomes "Focal Length". */
export function beautifyKey(name) {
    if (typeof name !== 'string' || !name) return name;
    return name[0].toUpperCase() + name.substring(1).replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

/** True for an absolute http or https URL (a value shown as a link). */
export function isUrl(str) {
    if (!str) return false;
    try {
        const url = new URL(str);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}
