// @ts-check
/**
 * taskAccess - who reads the tasks of a dataset (task.read of the permission matrix, a right of the organization): the
 * members of its organization (any level), its owner and the server administrators. The Registry refuses the task list,
 * its event stream and the tasks of other users to anybody else: a visitor (401) and a signed-in user who is not a member
 * (403). The user who started a task still reads it by its id (the status of an export), which summaryOfStatus turns into
 * the row of a list.
 *
 * main.js installs mayReadTasks as the access check of the task store (libs/tasks/taskMonitor setAccessCheck), which asks
 * it once per dataset it follows; the pages ask the store (listReadable).
 */
import { can, organizationPermissionsOf } from '@/libs/datasetPermissions';

/**
 * Whether the user may read the tasks of `dataset`. A visitor never may, and is asked nothing; a signed-in user may when
 * the organization, as the list of the organizations the user can read gives it (Organization.readableInfo, one request the
 * page shares), grants task.read. An organization out of that list grants nothing.
 * @param {{ org: string, registry?: { isLoggedIn: () => boolean, Organization: (org: string) => { readableInfo: (opts?: object) => Promise<any> } } }} dataset
 * @returns {Promise<boolean>}
 */
export async function mayReadTasks(dataset) {
    const registry = dataset?.registry;
    if (!registry || !registry.isLoggedIn()) return false;
    const organization = await registry.Organization(dataset.org).readableInfo({ skipUnauthorized: true });
    return can('task.read', organizationPermissionsOf(organization));
}

/**
 * The row of a task as the task list gives it (TaskSummaryDto), from its status (GET /tasks/{id}, TaskStatusDto): what a
 * reader of a list reads of a task it follows by its id.
 * @param {any} status
 * @returns {any}
 */
export function summaryOfStatus(status) {
    if (!status) return null;
    const { progress, ...rest } = status;
    return { ...rest, progressPercent: progress?.percent ?? null, phaseMessage: progress?.phase ?? null };
}
