// @ts-check
// Generated file: do not edit.
// Generated from Registry.Web/Models/OrganizationPermission.cs (PermissionMatrix and PermissionLevels).
// Regenerate with, from the Registry repository root:
//     REGISTRY_UPDATE_SNAPSHOTS=1 dotnet test Registry.Web.UnitTest --filter "FullyQualifiedName~PermissionMatrixModuleTests"
// The Hub build does not need the Registry tool chain: commit this file after it changes.

/** @typedef {'read' | 'write' | 'delete' | 'admin'} Capability */
/** @typedef {'organization' | 'dataset'} PermissionScope */
/** @typedef {{ value: number, key: string, name: string, role: string }} PermissionLevel */
/** @typedef {{ scope: PermissionScope, capability: Capability, membersOnly: boolean }} PermissionRow */

// The organization levels, lowest first, with the name and the role tag shown for each
/** @type {readonly Readonly<PermissionLevel>[]} */
export const PERMISSION_LEVELS = Object.freeze([
    Object.freeze({ value: 0, key: 'ReadOnly', name: 'Read Only', role: 'Viewer' }),
    Object.freeze({ value: 1, key: 'ReadWrite', name: 'Read/Write', role: 'Editor' }),
    Object.freeze({ value: 2, key: 'ReadWriteDelete', name: 'Read/Write/Delete', role: 'Editor+' }),
    Object.freeze({ value: 3, key: 'Admin', name: 'Admin', role: 'Admin' }),
]);

// What an action asks of a member, lowest first
/** @type {readonly Capability[]} */
export const CAPABILITIES = Object.freeze(['read', 'write', 'delete', 'admin']);

// Every guarded action: what it is done on and the capability it needs. A row with membersOnly needs the
// isMember of the organization's permissions too: the public read of a public organization grants none of them
/** @type {Readonly<Record<string, Readonly<PermissionRow>>>} */
export const PERMISSION_MATRIX = Object.freeze({
    'dataset.read': Object.freeze({ scope: 'dataset', capability: 'read', membersOnly: false }),
    'entry.copyToDataset': Object.freeze({ scope: 'dataset', capability: 'read', membersOnly: false }),
    'task.read': Object.freeze({ scope: 'organization', capability: 'read', membersOnly: true }),
    'dataset.create': Object.freeze({ scope: 'organization', capability: 'write', membersOnly: true }),
    'entry.upload': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'entry.createFolder': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'entry.edit': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'entry.move': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'entry.build': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'dataset.edit': Object.freeze({ scope: 'dataset', capability: 'write', membersOnly: false }),
    'entry.delete': Object.freeze({ scope: 'dataset', capability: 'delete', membersOnly: false }),
    'entry.deleteSource': Object.freeze({ scope: 'dataset', capability: 'delete', membersOnly: false }),
    'dataset.delete': Object.freeze({ scope: 'dataset', capability: 'delete', membersOnly: false }),
    'organization.edit': Object.freeze({ scope: 'organization', capability: 'admin', membersOnly: true }),
    'organization.manageMembers': Object.freeze({ scope: 'organization', capability: 'admin', membersOnly: true }),
    'organization.delete': Object.freeze({ scope: 'organization', capability: 'admin', membersOnly: true }),
});
