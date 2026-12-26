import ddb from 'ddb';
import { sidecarExtensionsOf } from '@/libs/entryTypeCapabilities';

/**
 * Discover sidecar files associated with a given entry path.
 *
 * A sidecar is a file in the same folder whose path is either
 * `<basename-without-extension>_<suffix>` (e.g. `model.spz` -> `model_cameras.json`,
 * `cloud.laz` -> `cloud_measurements.geojson`), a naming convention of the Hub, or
 * `<basename-without-extension>.<extension>` with an extension the server says libddb
 * reads with the type of the entry (`DJI_0316.MP4` -> `DJI_0316.SRT`, `roads.shp` -> `roads.dbf`).
 *
 * @param {Array} allEntries - file browser items (each with an `entry` object with `path`/`type`)
 * @param {string} entryPath - path of the main file being renamed
 * @returns {Array<{path: string, label: string}>} discovered sidecar files
 */
export function discoverSidecars(allEntries, entryPath) {
    if (!entryPath || !Array.isArray(allEntries)) return [];

    const base = entryPath.replace(/\.[^./\\]+$/, '');
    const prefix = `${base}_`;
    const main = allEntries.find(item => item?.entry?.path === entryPath);
    const extensions = main ? sidecarExtensionsOf(main.entry.type) : [];
    const isCompanion = path => path.startsWith(`${base}.`) && extensions.includes(path.substring(base.length + 1).toLowerCase());

    return allEntries
        .filter(item => {
            const entry = item && item.entry;
            if (!entry || !entry.path) return false;
            if (entry.path === entryPath) return false;
            if (ddb.entry.isDirectory(entry)) return false;
            if (isCompanion(entry.path)) return true;
            if (!entry.path.startsWith(prefix)) return false;

            // Suffix must stay within the same folder and have an extension
            const suffix = entry.path.substring(prefix.length);
            return suffix.length > 0 && suffix.indexOf('/') === -1 && suffix.indexOf('.') !== -1;
        })
        .map(item => ({
            path: item.entry.path,
            label: ddb.pathutils.basename(item.entry.path)
        }));
}
