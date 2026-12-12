import ddb from 'ddb';
import { isArchivePath } from '@/libs/entryTypeCapabilities';

// Type groupings used across the application
const MAP_VIEWABLE_TYPES = [ddb.entry.type.GEORASTER, ddb.entry.type.GEOIMAGE, ddb.entry.type.POINTCLOUD, ddb.entry.type.VECTOR, ddb.entry.type.GEOVIDEO];
const PANORAMA_TYPES = [ddb.entry.type.PANORAMA, ddb.entry.type.GEOPANORAMA];

// Helper functions
function isMapViewable(type) {
    return MAP_VIEWABLE_TYPES.includes(type);
}

/**
 * True for a vector without geolocation: a CAD drawing (DXF/DWG) with no coordinate
 * system, flagged by DroneDB at index time (properties.georeferenced === false). It has
 * no map footprint and no MVT tiles; it is shown without a globe in the unified viewer.
 */
function isLocalVector(entry) {
    return !!entry && entry.type === ddb.entry.type.VECTOR &&
        !!entry.properties && entry.properties.georeferenced === false;
}

/**
 * The one rule of "this entry opens in the map": the explorer's Open Map (toolbar and menu) and the
 * map viewer page (which refuses any other file) both ask it. A drawing without geolocation has
 * nothing to place on a map.
 */
function canOpenInMap(entry) {
    return !!entry && isMapViewable(entry.type) && !isLocalVector(entry);
}

/**
 * A photo with a footprint (a GeoImage whose ground the indexer computed): the map of the file itself draws it as a
 * raster, the map of a dataset or a folder shows it as a camera marker among the other photos.
 */
function isPhotoRaster(entry) {
    return !!entry && entry.type === ddb.entry.type.GEOIMAGE && !!entry.polygon_geom;
}

function isPanoramaType(type) {
    return PANORAMA_TYPES.includes(type);
}

// Returns true when the entry is a (supported) compressed archive file: the extensions are the
// server's (libs/entryTypeCapabilities.js).
function isArchiveFile(entry) {
    if (!entry || !entry.path) return false;
    if (ddb.entry.isDirectory(entry)) return false;
    return isArchivePath(entry.path);
}

// Returns the number of data bands, excluding alpha bands
function countDataBands(entry) {
    if (!entry || !Array.isArray(entry.properties?.bands)) return 0;
    return entry.properties.bands.filter(b => b.colorInterp !== 'Alpha').length;
}

// The one definition of "a georaster entry": the compare view, the context menu, the detail panel
// and the map's added layers all accept exactly these. Takes no entry (nothing selected) as false.
function isGeoraster(entry) {
    return !!entry && entry.type === ddb.entry.type.GEORASTER;
}

function isPlantHealthCapable(entry) {
    // GeoRasters need at least 2 data bands for vegetation indices / band mapping
    if (entry.type === ddb.entry.type.GEORASTER) return countDataBands(entry) >= 2;
    if (isPhotoRaster(entry) && /\.tiff?$/i.test(entry.path)) return true;
    return false;
}

function isRasterAnalysisCapable(entry) {
    if (!entry || !entry.properties) return false;

    // Explicit thermal sensor from EXIF detection (always capable)
    if (entry.properties.sensorCategory === 'thermal' && (entry.type === ddb.entry.type.GEORASTER || (entry.type === ddb.entry.type.GEOIMAGE && entry.polygon_geom && /\.tiff?$/i.test(entry.path)))) return true;

    // Single-band GeoRasters (thermal mosaics, DEMs, value rasters)
    if (entry.type === ddb.entry.type.GEORASTER && countDataBands(entry) === 1) return true;

    return false;
}

// Human-readable type names for display (extends entry.typeToHuman with display-friendly labels)
const TYPE_DISPLAY_NAMES = {
    [ddb.entry.type.DIRECTORY]: 'Folder',
    [ddb.entry.type.GENERIC]: 'File',
    [ddb.entry.type.GEOIMAGE]: 'GeoImage',
    [ddb.entry.type.GEORASTER]: 'GeoRaster',
    [ddb.entry.type.POINTCLOUD]: 'Point Cloud',
    [ddb.entry.type.IMAGE]: 'Image',
    [ddb.entry.type.DRONEDB]: 'DroneDB',
    [ddb.entry.type.MARKDOWN]: 'Markdown',
    [ddb.entry.type.VIDEO]: 'Video',
    [ddb.entry.type.GEOVIDEO]: 'GeoVideo',
    [ddb.entry.type.MODEL]: '3D Model',
    [ddb.entry.type.PANORAMA]: 'Panorama',
    [ddb.entry.type.GEOPANORAMA]: 'GeoPanorama',
    [ddb.entry.type.VECTOR]: 'Vector',
    [ddb.entry.type.GAUSSIAN_SPLAT]: 'Gaussian Splat',
    [ddb.entry.type.TILES3D]: '3D Tiles'
};

function getTypeDisplayName(type) {
    return TYPE_DISPLAY_NAMES[type] || 'Unknown';
}

// Sort entries with directories first, then by name.
// Pass descending=true to sort Z→A within each group (dirs stay first).
function sortEntriesDirectoriesFirst(entries, getPath, descending = false) {
    const mult = descending ? -1 : 1;
    return [...entries].sort((a, b) => {
        const aDir = ddb.entry.isDirectory(a);
        const bDir = ddb.entry.isDirectory(b);

        if (aDir && !bDir) return -1;
        if (!aDir && bDir) return 1;

        const aName = getPath ? getPath(a).toLowerCase() : a.path.toLowerCase();
        const bName = getPath ? getPath(b).toLowerCase() : b.path.toLowerCase();
        return (aName > bName ? 1 : -1) * mult;
    });
}

export {
    isMapViewable,
    isLocalVector,
    canOpenInMap,
    isPhotoRaster,
    isPanoramaType,
    isGeoraster,
    isPlantHealthCapable,
    isRasterAnalysisCapable,
    getTypeDisplayName,
    sortEntriesDirectoriesFirst,
    isArchiveFile
};
