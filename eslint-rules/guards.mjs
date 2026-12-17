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
// `const { canWrite } = permissions`, and destructuring it out of an object inside another, in a declaration or in the
// parameters of a function (`({ permissions: { canDelete } }) => canDelete`). Not matched, because they pass on a boolean
// that is already decided: `this.canWrite` and `props.canWrite` (a prop of the component), a bare `canWrite` (a prop or a
// ref of the template or of setup), the props destructured at the top of the parameters (`({ canWrite }) => ...`), and a
// property written in an object (`{ canWrite }`, `{ canWrite: can(...) }`, the arguments of a call)
const CAPABILITY_PROPERTY = `Property[key.name=/^${CAPABILITY_BOOLEANS}$/]`;
const CAPABILITY_READS = [
    `MemberExpression[computed=false][property.name=/^${CAPABILITY_BOOLEANS}$/]:not([object.type='ThisExpression']):not([object.name=/^\\$?props$/])`,
    `MemberExpression[computed=true][property.value=/^${CAPABILITY_BOOLEANS}$/]:not([object.type='ThisExpression']):not([object.name=/^\\$?props$/])`,
    `VariableDeclarator:not([init.type='ThisExpression']):not([init.name=/^\\$?props$/]) > ObjectPattern > ${CAPABILITY_PROPERTY}`,
    `Property > ObjectPattern > ${CAPABILITY_PROPERTY}`,
    `Property > AssignmentPattern > ObjectPattern > ${CAPABILITY_PROPERTY}`,
    // The numbers of the levels are the generated module's (PERMISSION_LEVELS), not `OrganizationPermissions.Admin`
    "MemberExpression[property.name='OrganizationPermissions']"
];

// A level value (`member.permissions`, `org?.permissions`, or a bare `permissions` destructured out of a member: the number
// of a member's level) compared with a number or with a level of the generated module, which decides by the level instead
// of by the matrix: `member.permissions >= 3`, `org.permissions === ADMIN_LEVEL`, `({ permissions }) => permissions >= 3`.
// Not matched: a level compared with another value read as data, to show its name or to edit it
// (`o.value === member.permissions` in the members dialog, the select of a level). A level renamed as it is destructured
// (`const { permissions: level } = member; level >= 3`) is not matched either: a selector sees the name of a value, not
// where it comes from, and the dataset permissions (the booleans can() reads) are destructured and renamed the same way
const COMPARISON = "BinaryExpression[operator=/^([<>]=?|[=!]==?)$/]";
const LEVEL_SIDE = side => `:matches([${side}.property.name='permissions'], [${side}.expression.property.name='permissions'], `
    + `[${side}.type='Identifier'][${side}.name='permissions'])`;
const NUMBER_SIDE = side => `:matches([${side}.value=type(number)], [${side}.name=/^(ADMIN_LEVEL|DEFAULT_PERMISSION_LEVEL)$/])`;
const LEVEL_READS = [
    `${COMPARISON}${LEVEL_SIDE('left')}${NUMBER_SIDE('right')}`,
    `${COMPARISON}${LEVEL_SIDE('right')}${NUMBER_SIDE('left')}`
];
const LEVEL_MESSAGE = 'Ask can(action, permissions) of libs/datasetPermissions.js whether an action is allowed, not the number '
    + 'of a level (a level shown or edited as data is compared with the options of PERMISSION_LEVEL_OPTIONS).';

const PERMISSION_ENTRIES = [
    ...CAPABILITY_READS.map(selector => ({ selector, message: CAPABILITY_MESSAGE })),
    ...LEVEL_READS.map(selector => ({ selector, message: LEVEL_MESSAGE }))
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
        entries: PERMISSION_ENTRIES,
        allow: []
    },
    {
        // Templates are not covered by no-restricted-syntax
        id: 'template-permissions',
        rule: 'vue/no-restricted-syntax',
        entries: PERMISSION_ENTRIES,
        allow: []
    },
    {
        // A box of PrimeVue has no icon unless each host passes one: the Hub's box takes it from the severity
        id: 'message-box',
        rule: 'no-restricted-imports',
        exempt: ['webapp/js/components/MessageBox.vue'],
        entries: ['primevue/message', 'primevue/inlinemessage'].map(name => (
            { name, message: 'Use components/MessageBox.vue (HubMessage for a text bound with v-model): it has the icon of its severity.' }
        )),
        allow: []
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
