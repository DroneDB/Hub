/**
 * Guard rules: patterns the Hub has moved away from may not come back.
 *
 * Each guard lists the files that still use the pattern today. A file on an allow-list
 * gets the rule without that guard's entries; every other file gets all of them.
 * When a file stops using a pattern, delete it from the list;
 * the lists only shrink.
 *
 * A guard covers the components and the composables. One that sets `everywhere: true` covers every
 * script of webapp/js (the libs, the stores, the helpers of a feature) as well. `exempt` lists the
 * files that are the one place allowed to do it (not an allow-list: it does not shrink).
 */
const SCOPE = ['webapp/js/**/*.vue', 'webapp/js/composables/**/*.js'];
const EVERY_SCRIPT = ['webapp/js/**/*.js'];
const inDefaultScope = file => file.endsWith('.vue') || file.startsWith('webapp/js/composables/');
// Specs read and write the storage and the network to set a case up
const SPECS = ['**/*.spec.js', '**/*.test.js'];

// The capability booleans of the server's permissions (libs/datasetPermissions.js maps them, can() reads them)
const CAPABILITY_BOOLEANS = 'can(Read|Write|Delete|Admin|ManageMembers)';
const CAPABILITY_MESSAGE = 'Ask can(action, permissions) of libs/datasetPermissions.js whether an action is allowed, '
    + 'not the capability booleans (a prop that forwards what can() answered is fine).';
// Reading a capability off an object: `permissions.canDelete`, `org.permissions?.canWrite`, `ds.permissions['canWrite']`,
// `const { canWrite } = permissions`. Not matched, because they pass on a boolean that is already decided: `this.canWrite`
// and `props.canWrite` (a prop of the component), a bare `canWrite` (a prop or a ref of the template or of setup), and a
// property written in an object (`{ canWrite }`, `{ canWrite: can(...) }`, the arguments of a call)
const CAPABILITY_READS = [
    `MemberExpression[computed=false][property.name=/^${CAPABILITY_BOOLEANS}$/]:not([object.type='ThisExpression']):not([object.name=/^\\$?props$/])`,
    `MemberExpression[computed=true][property.value=/^${CAPABILITY_BOOLEANS}$/]:not([object.type='ThisExpression']):not([object.name=/^\\$?props$/])`,
    `VariableDeclarator:not([init.type='ThisExpression']):not([init.name=/^\\$?props$/]) > ObjectPattern > Property[key.name=/^${CAPABILITY_BOOLEANS}$/]`,
    // The numbers of the levels are the generated module's (PERMISSION_LEVELS), not `OrganizationPermissions.Admin`
    "MemberExpression[property.name='OrganizationPermissions']"
];

// The files that still read the capability booleans off the server's permissions and are not converted yet: the viewers,
// the map, the reports, the upload, the transfer dialog and the shared state of the viewers, where the booleans decide
// what the tools of a viewer show. Delete a file from this list when it is converted: the lists only shrink
const PERMISSION_READERS = [
    'webapp/js/components/VisibilityButton.vue',
    'webapp/js/composables/useSavedView.js',
    'webapp/js/composables/useViewerEntry.js',
    'webapp/js/features/dataset/dialogs/TransferDialog.vue',
    'webapp/js/features/reports/ReportPage.vue',
    'webapp/js/features/reports/useReport.js',
    'webapp/js/features/viewers/map/MapViewerPage.vue',
    'webapp/js/features/viewers/markdown/MarkdownViewer.vue',
    'webapp/js/features/viewers/pointcloud/PotreeViewer.vue',
    'webapp/js/features/viewers/splat/SplatViewer.vue',
    'webapp/js/features/viewers/unified/UnifiedViewer.vue',
    'webapp/js/libs/map/controls/measureControl.js',
    'webapp/js/libs/upload/uploadForm.js'
];

export const GUARDS = [
    {
        id: 'mixins',
        rule: 'no-restricted-syntax',
        entries: [
            {
                // `export default { mixins }`, `defineComponent({ mixins })` (exported or not) and `app.mixin(...)`
                selector: "Property:matches([key.name='mixins'], [key.value='mixins']):matches("
                    + "ExportDefaultDeclaration > ObjectExpression > *, CallExpression[callee.name='defineComponent'] > ObjectExpression > *)",
                message: 'Use a composable from setup(), not a mixin.'
            },
            {
                selector: "CallExpression[callee.property.name='mixin']",
                message: 'Use a composable from setup(), not a global mixin.'
            }
        ],
        allow: []
    },
    {
        id: '$parent',
        rule: 'no-restricted-properties',
        entries: [{ property: '$parent', message: 'Pass data with props/emits, provide/inject or a store, not $parent.' }],
        allow: []
    },
    {
        // Templates are not covered by no-restricted-properties
        id: 'template-$parent',
        rule: 'vue/no-restricted-syntax',
        entries: [{
            selector: "Identifier[name='$parent']",
            message: 'Pass data with props/emits, provide/inject or a store, not $parent.'
        }],
        allow: []
    },
    {
        id: 'storage',
        rule: 'no-restricted-globals',
        entries: [
            { name: 'localStorage', message: 'Use libs/preferences.js or usePreference().' },
            { name: 'sessionStorage', message: 'Use libs/preferences.js.' }
        ],
        allow: []
    },
    {
        id: 'window-storage',
        rule: 'no-restricted-properties',
        entries: [
            { object: 'window', property: 'localStorage', message: 'Use libs/preferences.js or usePreference().' },
            { object: 'window', property: 'sessionStorage', message: 'Use libs/preferences.js.' },
            { object: 'window', property: 'fetch', message: 'Use the Registry client.' },
            ...['globalThis', 'self'].flatMap(object => [
                { object, property: 'localStorage', message: 'Use libs/preferences.js or usePreference().' },
                { object, property: 'sessionStorage', message: 'Use libs/preferences.js.' },
                { object, property: 'fetch', message: 'Use the Registry client.' }
            ])
        ],
        allow: []
    },
    {
        id: 'permissions',
        rule: 'no-restricted-syntax',
        everywhere: true,
        exempt: ['webapp/js/libs/datasetPermissions.js'],
        entries: CAPABILITY_READS.map(selector => ({ selector, message: CAPABILITY_MESSAGE })),
        allow: PERMISSION_READERS
    },
    {
        // Templates are not covered by no-restricted-syntax
        id: 'template-permissions',
        rule: 'vue/no-restricted-syntax',
        entries: CAPABILITY_READS.map(selector => ({ selector, message: CAPABILITY_MESSAGE })),
        allow: PERMISSION_READERS
    },
    {
        id: 'network',
        rule: 'no-restricted-globals',
        entries: [
            { name: 'fetch', message: 'Use the Registry client (Dataset/SysApi methods, httpClient.fetchRaw).' },
            { name: 'XMLHttpRequest', message: 'Use the Registry client.' }
        ],
        allow: []
    }
];

/** The guards that cover `file`: a script outside the components and the composables has those that say so. */
const guardsFor = file => GUARDS.filter(g => g.everywhere || inDefaultScope(file));

const rulesFor = (exclude = new Set(), guards = GUARDS) => {
    const byRule = {};
    for (const g of guards) {
        byRule[g.rule] ??= [];
        if (!exclude.has(g.id)) byRule[g.rule].push(...g.entries);
    }
    return Object.fromEntries(Object.entries(byRule).map(([rule, entries]) =>
        [rule, entries.length ? ['error', ...entries] : 'off']));
};

/** Flat-config objects: the guards for every component and composable, those of every script, then the allow-lists. */
export function guardConfigs() {
    const exceptions = new Map();
    for (const g of GUARDS) for (const f of [...g.allow, ...(g.exempt ?? [])]) {
        if (!exceptions.has(f)) exceptions.set(f, new Set());
        exceptions.get(f).add(g.id);
    }
    return [
        { files: SCOPE, ignores: SPECS, rules: rulesFor() },
        { files: EVERY_SCRIPT, ignores: [...SPECS, ...SCOPE], rules: rulesFor(new Set(), GUARDS.filter(g => g.everywhere)) },
        ...[...exceptions].map(([file, ids]) => ({ files: [file], ignores: SPECS, rules: rulesFor(ids, guardsFor(file)) }))
    ];
}
