import { describe, it, expect } from 'vitest';
import { CAPABILITIES, PERMISSION_LEVELS, PERMISSION_MATRIX } from '@/libs/generated/permissionMatrix';
import {
    ADMIN_PERMISSIONS, DEFAULT_PERMISSION_LEVEL, NO_PERMISSIONS, PERMISSION_LEVEL_OPTIONS, can, levelOf, normalizePermissions,
    organizationPermissionsOf, permissionLevelName, permissionsOf, permissionsOfLevel, roleOf
} from './datasetPermissions';

// What each level grants, written out here as the Registry's rule says it (Read Only reads, Read/Write adds write,
// Read/Write/Delete adds delete, Admin adds admin), not derived from the module under test
const GRANTED = {
    0: ['read'],
    1: ['read', 'write'],
    2: ['read', 'write', 'delete'],
    3: ['read', 'write', 'delete', 'admin']
};

// The booleans of the server for a member at a level: the one of a capability is set when the level grants it, and the
// member is a member of the organization (isMember)
const dtoOf = level => ({
    isMember: true,
    canRead: GRANTED[level].includes('read'),
    canWrite: GRANTED[level].includes('write'),
    canDelete: GRANTED[level].includes('delete'),
    canAdmin: GRANTED[level].includes('admin'),
    canManageMembers: GRANTED[level].includes('admin')
});

describe('can: every row of the matrix at every level', () => {
    const rows = Object.entries(PERMISSION_MATRIX);

    it('has the 16 rows of the permission matrix', () => {
        expect(rows).toHaveLength(16);
    });

    describe.each(rows)('%s', (action, row) => {
        it.each(PERMISSION_LEVELS.map(l => [l.name, l.value]))('at %s the answer is whether the level grants %s', (_name, level) => {
            expect(can(action, dtoOf(level))).toBe(GRANTED[level].includes(row.capability));
        });

        it('grants nothing without permissions', () => {
            expect(can(action, null)).toBe(false);
            expect(can(action, undefined)).toBe(false);
            expect(can(action, {})).toBe(false);
            expect(can(action, NO_PERMISSIONS)).toBe(false);
        });

        it('takes an organization of an older Registry, which sends canManageMembers and no canAdmin, as admin through that one', () => {
            const older = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
            expect(can(action, older)).toBe(true);
            const olderMember = { canRead: true, canWrite: true, canDelete: true, canManageMembers: false, isMember: true };
            expect(can(action, olderMember)).toBe(row.capability !== 'admin');
        });
    });

    it('lets a Read/Write/Delete member delete entries but neither edit nor delete the organization', () => {
        const rwd = dtoOf(2);
        expect(can('entry.delete', rwd)).toBe(true);
        expect(can('organization.edit', rwd)).toBe(false);
        expect(can('organization.delete', rwd)).toBe(false);
        expect(can('organization.manageMembers', rwd)).toBe(false);
    });

    it('lets a Read/Write member write but not delete', () => {
        const rw = dtoOf(1);
        expect(can('entry.upload', rw)).toBe(true);
        expect(can('entry.delete', rw)).toBe(false);
        expect(can('entry.deleteSource', rw)).toBe(false);
    });

    it('prefers canAdmin over canManageMembers when the server sends both', () => {
        expect(can('organization.edit', { canAdmin: true, canManageMembers: false, isMember: true })).toBe(true);
        expect(can('organization.edit', { canAdmin: false, canManageMembers: true, isMember: true })).toBe(false);
    });

    it('throws for an action that is not in the matrix, whatever the permissions', () => {
        expect(() => can('entry.fly', ADMIN_PERMISSIONS)).toThrow(/Unknown permission action: entry\.fly/);
        expect(() => can('toString', ADMIN_PERMISSIONS)).toThrow(/Unknown permission action/);
        expect(() => can(undefined, ADMIN_PERMISSIONS)).toThrow(/Unknown permission action/);
    });

    it('does not change what it is given', () => {
        const dto = Object.freeze({ canRead: true, canManageMembers: true, isMember: true });
        expect(can('organization.edit', dto)).toBe(true);
        expect(dto).toEqual({ canRead: true, canManageMembers: true, isMember: true });
    });
});

// The rows of the members of an organization (membersOnly: the tasks, creating datasets, the organization's own) need its
// isMember: the read of a public organization by a signed-in user who is not a member grants canRead and none of them
describe('the rows of the members of an organization', () => {
    const MEMBERS_ONLY = Object.entries(PERMISSION_MATRIX).filter(([, row]) => row.membersOnly).map(([action]) => action);

    it('are the rows of the organization scope, task.read among them', () => {
        expect(MEMBERS_ONLY).toContain('task.read');
        expect(MEMBERS_ONLY.sort()).toEqual(Object.entries(PERMISSION_MATRIX).filter(([, row]) => row.scope === 'organization').map(([a]) => a).sort());
    });

    it('are refused to a non-member of a public organization, granted to a Read Only member, refused to a visitor', () => {
        const publicNonMember = { canRead: true, canWrite: false, canDelete: false, canAdmin: false, canManageMembers: false, isMember: false };
        expect(can('task.read', publicNonMember)).toBe(false);
        expect(can('task.read', { ...publicNonMember, isMember: true })).toBe(true);
        expect(can('task.read', null)).toBe(false);
        // A row of the dataset needs no membership: the dataset's own permissions say it
        expect(can('dataset.read', publicNonMember)).toBe(true);
    });
});

describe('the mapping of the server permissions', () => {
    it('maps the booleans of a dataset from its root entry, with no admin', () => {
        const root = { properties: { permissions: { canRead: true, canWrite: true, canDelete: false } } };
        expect(permissionsOf(root)).toEqual({ canRead: true, canWrite: true, canDelete: false, canAdmin: false, isMember: false });
    });

    it('grants nothing for a missing root entry, properties or permissions', () => {
        for (const root of [null, undefined, {}, { properties: {} }, { properties: { permissions: null } }]) {
            expect(permissionsOf(root)).toEqual(NO_PERMISSIONS);
        }
    });

    it('returns a copy that the caller may keep, not the shared constant', () => {
        expect(permissionsOf(null)).not.toBe(NO_PERMISSIONS);
        expect(Object.isFrozen(NO_PERMISSIONS)).toBe(true);
    });

    it('maps an organization, its canAdmin or, absent, its canManageMembers', () => {
        expect(organizationPermissionsOf({ permissions: { canRead: true, canWrite: true, canDelete: true, canAdmin: true, canManageMembers: true, isMember: true } }))
            .toEqual({ canRead: true, canWrite: true, canDelete: true, canAdmin: true, isMember: true });
        expect(organizationPermissionsOf({ permissions: { canRead: true, canWrite: true, canDelete: true, canManageMembers: true } }).canAdmin)
            .toBe(true);
        expect(organizationPermissionsOf({ permissions: { canRead: true, canWrite: true } }).canAdmin).toBe(false);
        expect(organizationPermissionsOf({})).toEqual(NO_PERMISSIONS);
        expect(organizationPermissionsOf(null)).toEqual(NO_PERMISSIONS);
    });

    it('turns every value into a boolean', () => {
        expect(normalizePermissions({ canRead: 1, canWrite: 'yes', canDelete: 0, canAdmin: undefined, isMember: 1 }))
            .toEqual({ canRead: true, canWrite: true, canDelete: false, canAdmin: false, isMember: true });
    });

    it('has the permissions of the owner of an organization grant every action', () => {
        for (const action of Object.keys(PERMISSION_MATRIX)) expect(can(action, ADMIN_PERMISSIONS)).toBe(true);
    });
});

describe('the levels', () => {
    it('derives the permissions of a level from the capabilities up to its own', () => {
        for (const { value } of PERMISSION_LEVELS) {
            const granted = permissionsOfLevel(value);
            expect(granted).toEqual({
                canRead: GRANTED[value].includes('read'),
                canWrite: GRANTED[value].includes('write'),
                canDelete: GRANTED[value].includes('delete'),
                canAdmin: GRANTED[value].includes('admin'),
                isMember: true
            });
        }
        expect(permissionsOfLevel(-1)).toEqual(NO_PERMISSIONS);
    });

    it('names the highest level the permissions grant, and its role tag', () => {
        expect(PERMISSION_LEVELS.map(l => [l.name, roleOf(permissionsOfLevel(l.value))]))
            .toEqual([['Read Only', 'Viewer'], ['Read/Write', 'Editor'], ['Read/Write/Delete', 'Editor+'], ['Admin', 'Admin']]);
        expect(levelOf(permissionsOfLevel(2))?.key).toBe('ReadWriteDelete');
        expect(roleOf(NO_PERMISSIONS)).toBeNull();
        expect(roleOf(null)).toBeNull();
        expect(roleOf({ canRead: true, canWrite: true, canDelete: true, canManageMembers: true })).toBe('Admin');
    });

    it('lists the levels as options, with Read/Write as the level of a new member', () => {
        expect(PERMISSION_LEVEL_OPTIONS).toEqual([
            { value: 0, label: 'Read Only' },
            { value: 1, label: 'Read/Write' },
            { value: 2, label: 'Read/Write/Delete' },
            { value: 3, label: 'Admin' }
        ]);
        expect(DEFAULT_PERMISSION_LEVEL).toBe(1);
        expect(permissionLevelName(2)).toBe('Read/Write/Delete');
        expect(permissionLevelName(9)).toBe('');
    });

    it('keeps the capabilities in the order of the levels', () => {
        expect(CAPABILITIES).toHaveLength(PERMISSION_LEVELS.length);
        expect(PERMISSION_LEVELS.map(l => l.value)).toEqual([0, 1, 2, 3]);
    });
});
