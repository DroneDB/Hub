/**
 * Who reads the tasks of a dataset: task.read of the permission matrix, a right of the organization that its members
 * (any level), its owner and the administrators have. A visitor never may and is asked nothing; a signed-in user may when
 * the organization, from the list of those the user can read, grants it. A task followed by its id reads as a row of the
 * list.
 */
import { describe, it, expect, vi } from 'vitest';
import { mayReadTasks, summaryOfStatus } from './taskAccess';
import { PERMISSION_MATRIX } from '@/libs/generated/permissionMatrix';

function datasetFor({ loggedIn = true, organization = null } = {}) {
    const readableInfo = vi.fn(async () => organization);
    const registry = { isLoggedIn: () => loggedIn, Organization: vi.fn(() => ({ readableInfo })) };
    return { dataset: { org: 'acme', ds: 'site', registry }, registry, readableInfo };
}

describe('mayReadTasks', () => {
    it('is the task.read row of the matrix: the read of the organization, by its members only', () => {
        expect(PERMISSION_MATRIX['task.read']).toEqual({ scope: 'organization', capability: 'read', membersOnly: true });
    });

    // GET /orgs gives a public organization canRead for anybody signed in, and isMember for its members only
    it('is false for a signed-in user who is not a member of a public organization, true for a Read Only member', async () => {
        const outsider = datasetFor({ organization: { slug: 'acme', isPublic: true, permissions: { canRead: true, isMember: false } } });
        await expect(mayReadTasks(outsider.dataset)).resolves.toBe(false);
        const reader = datasetFor({ organization: { slug: 'acme', isPublic: true, permissions: { canRead: true, isMember: true } } });
        await expect(mayReadTasks(reader.dataset)).resolves.toBe(true);
    });

    it('is false for a visitor, who is asked nothing', async () => {
        const { dataset, registry } = datasetFor({ loggedIn: false });
        await expect(mayReadTasks(dataset)).resolves.toBe(false);
        expect(registry.Organization).not.toHaveBeenCalled();
    });

    it('is true for a member of the organization at any level, and for its owner or an administrator', async () => {
        for (const permissions of [{ canRead: true, isMember: true }, { canRead: true, canWrite: true, canDelete: true, canAdmin: true, isMember: true }]) {
            const { dataset, registry, readableInfo } = datasetFor({ organization: { slug: 'acme', permissions } });
            await expect(mayReadTasks(dataset)).resolves.toBe(true);
            expect(registry.Organization).toHaveBeenCalledWith('acme');
            expect(readableInfo).toHaveBeenCalledWith({ skipUnauthorized: true });
        }
    });

    it('is false for a user who reads a shared dataset of an organization out of their list', async () => {
        const { dataset } = datasetFor({ organization: null });
        await expect(mayReadTasks(dataset)).resolves.toBe(false);
    });
});

describe('summaryOfStatus', () => {
    it('gives the status of a task the fields of a row of the list', () => {
        const status = { taskId: 't1', toolId: 'export', state: 'Processing', progress: { percent: 40, phase: 'Writing', message: null }, error: null, logTail: ['a'] };
        expect(summaryOfStatus(status)).toMatchObject({ taskId: 't1', toolId: 'export', state: 'Processing', progressPercent: 40, phaseMessage: 'Writing', error: null });
        expect(summaryOfStatus(null)).toBeNull();
    });
});
