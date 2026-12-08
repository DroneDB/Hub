// @ts-check
/**
 * Whether a point cloud has a place on the Earth, from its entry alone. It imports nothing, so the dataset page (the
 * Open Map action, the properties of a cloud) asks it without loading proj4 and the map libraries that the geometry of
 * the 3D viewer's measurements needs (pointCloudGeometry).
 */

/**
 * Whether a point cloud entry has a place on the Earth: the map draws a cloud by the footprint libddb records for
 * it (`polygon_geom`), and records none for a cloud whose coordinate system is missing, local (a site system),
 * ignored because the coordinates do not fit it, or one that cannot be taken to WGS84. Such a cloud cannot be
 * placed on the map. The one rule that the Open Map action and the properties of a cloud both ask.
 * @param {any} entry
 * @returns {boolean}
 */
export function isPointCloudLocated(entry) {
    return !!entry?.polygon_geom;
}
