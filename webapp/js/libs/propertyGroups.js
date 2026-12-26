/**
 * The sections of the properties table of a file: which property goes under which heading, in which order, and
 * the label of each row. The keys are those of buildAllProperties after tidyProperties (libs/propertiesUtils.js);
 * a key no section names goes under Other, so a property libddb adds later is still shown.
 */
import ddb from 'ddb';
import { beautifyKey } from '@/libs/propertiesUtils';
import icons from '@/libs/icons';
import { FLIGHT_PATH_ICON, POINT_ICON } from '@/libs/glyphs';
import { isVideoType } from '@/libs/videoProperties';

const T = ddb.entry.type;

// The keys of the stored metadata of an entry: buildAllProperties puts them under this one key, and the
// Metadata section shows each of them as a row of its own
export const METADATA_KEY = 'metadata';

// The fields of a radiometric picture (thermalFields of libs/thermalImage.js: the sensor, the range, the emissivity...),
// which the photo viewer adds under this one key: the Thermal section shows each of them as a row of its own
export const THERMAL_KEY = 'thermal';

// The keys whose value is a set of fields shown as rows under a section of their own (the section has the key's id)
const EXPANDED_KEYS = [METADATA_KEY, THERMAL_KEY];

// The width and height of a file as one row (tidyProperties): the size of a picture, or of a raster
const DIMENSIONS_KEY = 'Dimensions';

const IMAGE_TYPES = [T.GEOIMAGE, T.IMAGE, T.PANORAMA, T.GEOPANORAMA];

/**
 * The sections, in the order they are shown, each with the icon of its heading and its keys in the order of its rows
 * (a section of a kind of file has the icon of that type, libs/icons.js). A section without any of its keys is not shown.
 */
export const PROPERTY_GROUPS = Object.freeze([
    { id: 'file', label: 'File', icon: 'fa-regular fa-file', keys: ['type', 'path', 'size', 'modified', 'captureTime'] },
    {
        id: 'location', label: 'Location', icon: POINT_ICON,
        keys: ['coordinates', 'altitude', 'coordinate system', 'streamed in', 'georeferenced', 'georef', 'gpsXYAccuracy', 'gpsZAccuracy', 'gpsDop']
    },
    {
        id: 'camera', label: 'Camera', icon: 'fa-solid fa-camera',
        keys: ['camera', 'sensor', 'sensorCategory', 'focalLength', 'sensorSize', 'sensorWidth', 'sensorHeight', DIMENSIONS_KEY,
            'bandName', 'centralWavelength', 'projectionType', 'croppedX', 'croppedY', 'croppedWidth', 'croppedHeight']
    },
    { id: THERMAL_KEY, label: 'Thermal', icon: 'fa-solid fa-temperature-half', keys: [] },
    { id: 'orientation', label: 'Orientation', icon: 'fa-regular fa-compass', keys: ['cameraAngles', 'cameraRollAxis', 'gpsImgDirection', 'poseAngles'] },
    { id: 'flight', label: 'Flight', icon: FLIGHT_PATH_ICON, keys: ['flightSpeed', 'flightSpeed3D', 'flightSpeedX', 'flightSpeedY', 'flightSpeedZ', 'gpsTrack'] },
    {
        id: 'video', label: 'Video', icon: icons.getForType(T.VIDEO),
        keys: ['duration', 'frame rate', 'codec', 'resolution', 'telemetry source', 'altitude reference', 'height above take-off']
    },
    { id: 'raster', label: 'Raster', icon: icons.getForType(T.GEORASTER), keys: [DIMENSIONS_KEY, 'bands', 'resolution', 'hasMask'] },
    { id: 'pointCloud', label: 'Point Cloud', icon: icons.getForType(T.POINTCLOUD), keys: ['pointCount', 'dimensions'] },
    { id: 'vector', label: 'Vector', icon: icons.getForType(T.VECTOR), keys: ['vector'] },
    { id: 'model', label: '3D', icon: icons.getForType(T.MODEL), keys: ['geometricError', 'tilesetVersion'] },
    { id: METADATA_KEY, label: 'Metadata', icon: 'fa-solid fa-tags', keys: [] },
    { id: 'other', label: 'Other', icon: 'fa-solid fa-ellipsis', keys: [] }
]);

// The section that says most about a file of a type: it comes right after File
const MAIN_GROUP_OF_TYPE = {
    [T.VIDEO]: 'video',
    [T.GEOVIDEO]: 'video',
    [T.GEORASTER]: 'raster',
    [T.POINTCLOUD]: 'pointCloud',
    [T.VECTOR]: 'vector',
    [T.MODEL]: 'model',
    [T.TILES3D]: 'model',
    [T.GAUSSIAN_SPLAT]: 'model'
};

// Labels that the key does not give well ("gpsXYAccuracy" would read "Gps XYAccuracy"); every other key is
// written by beautifyKey
const LABELS = Object.freeze({
    cameraAngles: 'Pitch / Roll / Yaw',
    poseAngles: 'Heading / Pitch / Roll',
    cameraRollAxis: 'Roll Axis',
    gpsImgDirection: 'Image Direction',
    gpsTrack: 'Track',
    gpsXYAccuracy: 'GPS Horizontal Accuracy',
    gpsZAccuracy: 'GPS Vertical Accuracy',
    gpsDop: 'GPS DOP',
    flightSpeed3D: 'Flight Speed (3D)',
    sensorCategory: 'Sensor Type'
});

/** A property key as a label: "focalLength" becomes "Focal Length", "gpsDop" "GPS DOP". */
export function propertyLabel(key) {
    return Object.hasOwn(LABELS, key) ? LABELS[key] : beautifyKey(key);
}

// The section of a key for a file of a type; null for a key no section names
function groupOfKey(key, entryType) {
    // A key of the video section is that section's for a video only: the resolution of a raster is its ground resolution
    const video = PROPERTY_GROUPS.find(g => g.id === 'video');
    if (isVideoType(entryType) && video.keys.includes(key)) return video.id;
    if (key === DIMENSIONS_KEY) return IMAGE_TYPES.includes(entryType) || entryType == null ? 'camera' : 'raster';
    if (EXPANDED_KEYS.includes(key)) return key;
    const group = PROPERTY_GROUPS.find(g => g !== video && g.keys.includes(key));
    return group ? group.id : null;
}

// The sections in the order they are shown for a file of a type
function orderedGroups(entryType) {
    const main = MAIN_GROUP_OF_TYPE[entryType];
    if (!main) return PROPERTY_GROUPS;
    const first = PROPERTY_GROUPS.filter(g => g.id === 'file');
    const mainGroup = PROPERTY_GROUPS.filter(g => g.id === main);
    return [...first, ...mainGroup, ...PROPERTY_GROUPS.filter(g => g.id !== 'file' && g.id !== main)];
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The rows of a file's properties in sections: [{ id, label, icon, rows }], each row { key, value }. The rows of a section
 * follow its keys; those of Other keep the order of the object. The stored metadata (the `metadata` key) is a row
 * for each of its keys under Metadata, with a key of its own ("metadata:<key>") so it never takes the
 * look of a property of the file that has the same name; the thermal fields (the `thermal` key) the same under Thermal.
 * Sections without rows are left out.
 * @param {Record<string, any>} props  the tidied properties (tidyProperties)
 * @param {number|string|null} [entryType]  the type of the entry (ddb.entry.type)
 * @returns {{ id: string, label: string, icon: string, rows: { key: string, label?: string, value: any }[] }[]}
 */
export function groupProperties(props, entryType = null) {
    const type = entryType == null || entryType === '' ? null : Number(entryType);
    const byGroup = new Map(PROPERTY_GROUPS.map(g => [g.id, []]));
    for (const [key, value] of Object.entries(props ?? {})) {
        if (EXPANDED_KEYS.includes(key) && isPlainObject(value)) {
            for (const [field, fieldValue] of Object.entries(value)) {
                byGroup.get(key).push({ key: `${key}:${field}`, label: field, value: fieldValue });
            }
            continue;
        }
        byGroup.get(groupOfKey(key, type) ?? 'other').push({ key, value });
    }
    return orderedGroups(type)
        .map(g => {
            const rows = byGroup.get(g.id);
            if (g.keys.length) rows.sort((a, b) => g.keys.indexOf(a.key) - g.keys.indexOf(b.key));
            return { id: g.id, label: g.label, icon: g.icon, rows };
        })
        .filter(g => g.rows.length);
}
