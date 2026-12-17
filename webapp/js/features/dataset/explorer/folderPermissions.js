// @ts-check
/**
 * What the user may do in the folder on show: what the dataset gives, and nothing in a folder that cannot be read. A folder
 * the server refuses to list has no place to put files in, so Upload, New folder and Paste are not offered, a drop of files
 * or a paste does not start an upload, and nothing of it is moved.
 */
import { NO_PERMISSIONS } from '@/libs/datasetPermissions';

/**
 * @param {Partial<import('@/libs/datasetPermissions').Permissions>} permissions  those of the dataset
 * @param {boolean} unreadable  the folder on show cannot be read (see useDatasetListing)
 * @returns {Partial<import('@/libs/datasetPermissions').Permissions>}
 */
export function permissionsInFolder(permissions, unreadable) {
    return unreadable ? NO_PERMISSIONS : permissions;
}
