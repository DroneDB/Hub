// @ts-check
/**
 * What the signed-in user may do, in one place. The server sends one boolean per capability for the
 * dataset (on the root entry: `ds.info()[0].properties.permissions`) and for the organization
 * (`org.permissions`); the permission matrix (libs/generated/permissionMatrix.js, written by the
 * Registry) says which capability, of which of the two, each guarded action needs. `can()` is the one
 * way to ask: no component or lib reads those booleans to show or hide an action (the guard rule
 * `permissions` in eslint-rules/guards.mjs fails a direct read outside this file).
 *
 * The organization levels (names, role tags, values) come from the same generated module.
 */
import { CAPABILITIES, PERMISSION_LEVELS, PERMISSION_MATRIX } from '@/libs/generated/permissionMatrix';

/**
 * The booleans the server sends, mapped: one per capability. `canManageMembers` of an organization
 * is the admin capability under its old name (`canAdmin` is absent from an older server). `isMember`: the user is a
 * member of the organization (any level), its owner or a server administrator; the read of a public organization by
 * anybody else grants `canRead` and no membership. The rows of the matrix marked membersOnly need it.
 * @typedef {{ canRead: boolean, canWrite: boolean, canDelete: boolean, canAdmin: boolean, isMember: boolean }} Permissions
 */

/** The name of each capability's boolean, in the order of CAPABILITIES (a level grants those up to its own). */
const BOOLEAN_OF = Object.freeze({ read: 'canRead', write: 'canWrite', delete: 'canDelete', admin: 'canAdmin' });

/** @type {Readonly<Permissions>} */
export const NO_PERMISSIONS = Object.freeze({ canRead: false, canWrite: false, canDelete: false, canAdmin: false, isMember: false });

/** What the owner of an organization and an administrator of the instance can do with it. */
export const ADMIN_PERMISSIONS = Object.freeze({ canRead: true, canWrite: true, canDelete: true, canAdmin: true, canManageMembers: true, isMember: true });

/**
 * The booleans of the server's DTO as `Permissions`: a missing object grants nothing, a missing
 * `canAdmin` is `canManageMembers` (an older Registry has only that one).
 * @param {any} dto  the `permissions` of a dataset or of an organization, or null
 * @returns {Permissions}
 */
export function normalizePermissions(dto) {
    if (!dto) return { ...NO_PERMISSIONS };
    return {
        canRead: !!dto.canRead,
        canWrite: !!dto.canWrite,
        canDelete: !!dto.canDelete,
        canAdmin: !!(dto.canAdmin ?? dto.canManageMembers),
        isMember: !!dto.isMember
    };
}

/**
 * @param {any} rootEntry the dataset's root entry (or null)
 * @returns {Permissions}
 */
export function permissionsOf(rootEntry) {
    return normalizePermissions(rootEntry && rootEntry.properties && rootEntry.properties.permissions);
}

/**
 * The permissions of an organization from its DTO (or the DTO's `permissions`).
 * @param {any} org  an organization of the server, or null
 * @returns {Permissions}
 */
export function organizationPermissionsOf(org) {
    return normalizePermissions(org && org.permissions);
}

/**
 * Whether `permissions` allow a guarded action of the matrix. The permissions are those of the scope
 * the action is on (the organization's for `organization.*` and `dataset.create`, the dataset's for the
 * rest); none grants nothing. Server feature switches (read-only organizations, member management
 * off) are not part of the answer: the caller applies them after.
 * @param {string} action  an id of the matrix ('entry.delete', 'organization.edit'...)
 * @param {Partial<Permissions> & { canManageMembers?: boolean } | null | undefined} permissions
 * @returns {boolean}
 */
export function can(action, permissions) {
    const row = Object.hasOwn(PERMISSION_MATRIX, action) ? PERMISSION_MATRIX[action] : null;
    if (!row) throw new Error(`Unknown permission action: ${action}`);
    const granted = normalizePermissions(permissions);
    // A row of the members of the organization: the public read of a public organization grants none of them
    return granted[BOOLEAN_OF[row.capability]] && (!row.membersOnly || granted.isMember);
}

/**
 * The props composables/useDragDrop reads from a view that has `permissions` and `currentPath` props: a drag starts
 * and the view's own items are dropped when the permissions allow a move, and files dropped from the computer are
 * accepted when they allow an upload.
 * @param {{ permissions?: any, currentPath?: string | null }} props  the view's props (reactive)
 * @returns {{ canMove: boolean, canUpload: boolean, currentPath: string | null | undefined }}
 */
export function dragDropProps(props) {
    return {
        get canMove() { return can('entry.move', props.permissions); },
        get canUpload() { return can('entry.upload', props.permissions); },
        get currentPath() { return props.currentPath; }
    };
}

/**
 * The permissions a member of the level `value` (0..3) has: the capabilities up to the level's own, as the Registry
 * derives them. Nothing for a value that is no level.
 * @param {number} value
 * @returns {Permissions}
 */
export function permissionsOfLevel(value) {
    const granted = { ...NO_PERMISSIONS };
    PERMISSION_LEVELS.forEach((level, i) => {
        if (level.value <= value) granted[BOOLEAN_OF[CAPABILITIES[i]]] = true;
    });
    // A member, at any level
    granted.isMember = granted.canRead;
    return granted;
}

/**
 * The highest organization level the permissions grant, or null when they grant nothing.
 * @param {any} permissions
 * @returns {import('@/libs/generated/permissionMatrix').PermissionLevel | null}
 */
export function levelOf(permissions) {
    const granted = normalizePermissions(permissions);
    // The levels and the capabilities are in the same order: a level grants the capabilities up to its own
    for (let i = CAPABILITIES.length - 1; i >= 0; i--) {
        if (granted[BOOLEAN_OF[CAPABILITIES[i]]]) return PERMISSION_LEVELS[i];
    }
    return null;
}

/**
 * The role tag of what the permissions grant (Viewer, Editor, Editor+, Admin), or null.
 * @param {any} permissions
 * @returns {string | null}
 */
export function roleOf(permissions) {
    return levelOf(permissions)?.role ?? null;
}

/**
 * The levels as the options of a select (the value the server stores, the name shown). Frozen, and typed as the plain array
 * that the options of a select take.
 * @type {{ value: number, label: string }[]}
 */
export const PERMISSION_LEVEL_OPTIONS = /** @type {any} */ (Object.freeze(PERMISSION_LEVELS.map(l => Object.freeze({ value: l.value, label: l.name }))));

/** The level a new member gets: Read/Write. */
export const DEFAULT_PERMISSION_LEVEL = (PERMISSION_LEVELS.find(l => l.key === 'ReadWrite') ?? PERMISSION_LEVELS[1]).value;

/** The value of the lowest level, Read Only: a person who has only it is a viewer. */
export const READ_ONLY_LEVEL = (PERMISSION_LEVELS.find(l => l.key === 'ReadOnly') ?? PERMISSION_LEVELS[0]).value;

/** What each level lets a person do, in plain words: to the person invited, and to the one who chooses it. */
const LEVEL_WORDS = Object.freeze({
    ReadOnly: { own: 'View and download', given: 'Views and downloads' },
    ReadWrite: { own: 'View, upload and edit', given: 'Also uploads and edits' },
    ReadWriteDelete: { own: 'View, edit and delete files', given: 'Also deletes files' },
    Admin: { own: 'Manage datasets and people', given: 'Also manages datasets and people' }
});

/**
 * What a level value lets a person do, or '' for a value that is none.
 * @param {number} value
 * @param {'own'|'given'} [voice]  own: told to the person who gets the level; given: to the one who chooses it
 */
export function permissionLevelExplanation(value, voice = 'own') {
    const level = PERMISSION_LEVELS.find(l => l.value === value);
    return level ? LEVEL_WORDS[level.key]?.[voice] ?? '' : '';
}

/** The value of the highest level, Admin. */
export const ADMIN_LEVEL = (PERMISSION_LEVELS.find(l => l.key === 'Admin') ?? PERMISSION_LEVELS[PERMISSION_LEVELS.length - 1]).value;

/**
 * The name of a level value ('Read/Write'), or '' for a value that is none.
 * @param {number} value
 */
export function permissionLevelName(value) {
    return PERMISSION_LEVELS.find(l => l.value === value)?.name ?? '';
}
