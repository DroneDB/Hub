// @ts-check
/**
 * A file the map cannot place, and what the Hub says about it: a point cloud with no location (isPointCloudLocated).
 * The Open Map action of the dataset page and the map viewer opened at its address say it the same way, with the viewer
 * that shows the cloud as it is.
 */
import ddb from 'ddb';
import { isPointCloudLocated } from '@/libs/map/pointCloudLocation';

/**
 * Whether the map has nothing to draw for an entry: a point cloud with no place on the Earth.
 * @param {any} entry
 */
export const notOnTheMap = entry => !!entry && entry.type === ddb.entry.type.POINTCLOUD && !isPointCloudLocated(entry);

/**
 * Says that the map cannot place the point cloud, with the action that opens it in the 3D viewer.
 * @param {{ warn: (text: string, options?: any) => any }} notify
 * @param {{ path: string }} entry
 * @param {() => void} openIn3d
 */
export function tellNotOnTheMap(notify, entry, openIn3d) {
    notify.warn(`${ddb.pathutils.basename(entry.path)} cannot be placed on the map: the point cloud has no location.`, {
        summary: 'Not on the map',
        life: 'long',
        action: { label: 'Open in the 3D viewer', run: openIn3d }
    });
}
