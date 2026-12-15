// @ts-check
/**
 * The input rules the Registry owns, as `GET /sys/features` publishes them in
 * `inputRules`: user and role names, e-mail, entry names, the "already exists" message and its case rule, the
 * cron words that switch a job off and the Latin letter rule of organization and dataset names.
 * Slugs are in libs/slug.js, which reads the same rules. Every Hub form checks its input
 * here, and shows the published description or message at the field.
 *
 * FALLBACK_INPUT_RULES is not a second source of truth: it is what the Registry publishes (its
 * golden sys-features.json), used field by field only when the server did not send a value (an
 * older Registry, or a features request that failed). The server's check stays the authority.
 */

import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';

/**
 * @typedef {{ pattern: string, minLength: number|null, maxLength: number|null, description: string, message: string|null }} PatternRule
 * @typedef {{ pattern: string, reservedNames: string[], rootReservedNames: string[], description: string }} EntryNameRule
 * @typedef {{ message: string, caseInsensitive: boolean }} NameClashRule
 * @typedef {{ disableWords: string[], minFields: number, maxFields: number, macros: string[], description: string }} CronRule
 * @typedef {{ pattern: string, normalization: string, description: string, message: string, messageWithoutSlug: string }} LatinNameRule
 * @typedef {{ pattern: string|null, minLength: number|null, maxLength: number|null, description: string, message: string|null }} LengthRule
 * @typedef {{ slug: PatternRule, name: PatternRule, email: PatternRule, entryName: EntryNameRule, nameClash: NameClashRule, cron: CronRule, latinName: LatinNameRule, displayName: LengthRule, descriptionText: LengthRule }} InputRules
 */

/** The rules as the Registry publishes them (Registry.Web.UnitTest golden sys-features.json). */
export const FALLBACK_INPUT_RULES = /** @type {Readonly<InputRules>} */ (Object.freeze({
    slug: Object.freeze({
        pattern: '^(?!.*--)[a-z0-9][a-z0-9_\\-]{1,127}$',
        minLength: 2,
        maxLength: 128,
        description: "it has 2 to 128 characters (lowercase letters, digits, '_' and '-'), starts with a letter or digit and has no '--'",
        message: null
    }),
    name: Object.freeze({
        pattern: '^[a-z0-9]{1,127}$',
        minLength: 1,
        maxLength: 127,
        description: '1 to 127 characters: lowercase letters (a–z) and digits (0–9)',
        message: null
    }),
    email: Object.freeze({
        pattern: '^[^\\s@]+@[^\\s@]+$',
        minLength: null,
        maxLength: null,
        description: 'one address, such as name@example.com',
        message: 'The e-mail address is not valid: enter one address, such as name@example.com'
    }),
    entryName: Object.freeze({
        pattern: '^(?![A-Za-z]:)(?!\\.\\.?$)(?!\\s*$)[^\\/\\\\\\u0000]+$',
        reservedNames: Object.freeze(['.ddb']),
        rootReservedNames: Object.freeze(['.uploads']),
        description: "a name that is not empty, not '.' or '..', has no '/', '\\' or NUL character, does not start with a drive (such as 'C:') and is not a reserved name"
    }),
    nameClash: Object.freeze({
        message: "A file or folder named '{name}' already exists in this folder",
        caseInsensitive: true
    }),
    cron: Object.freeze({
        disableWords: Object.freeze(['disabled', 'off', 'none']),
        minFields: 5,
        maxFields: 6,
        macros: Object.freeze(['@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly', '@every_minute', '@every_second']),
        description: "leave it empty for the default schedule; 'disabled', 'off' or 'none' (any case) turns the job off; a macro such as '@daily' is a schedule; any other value has 5 or 6 fields separated by spaces"
    }),
    latinName: Object.freeze({
        pattern: '[A-Za-z0-9ØøÆæßẞŁł]',
        normalization: 'NFD',
        description: 'the name needs a Latin letter (a–z) or a digit (accents are dropped), unless you enter a slug',
        message: 'Use at least one Latin letter (a–z) or digit in the name, or enter a slug',
        messageWithoutSlug: 'Use at least one Latin letter (a–z) or digit'
    }),
    displayName: Object.freeze({
        pattern: null,
        minLength: 1,
        maxLength: 256,
        description: '1 to 256 characters',
        message: 'The name is too long: use 1 to 256 characters'
    }),
    descriptionText: Object.freeze({
        pattern: null,
        minLength: null,
        maxLength: 2000,
        description: 'up to 2000 characters',
        message: 'The description is too long: use up to 2000 characters'
    })
}));

/** The features object (`reg.features`), or null in a test that mocks the registry without it. */
function served() {
    const features = /** @type {any} */ (reg)?.features;
    const value = typeof features?.value === 'function' ? features.value(Features.INPUT_RULES) : null;
    return value && typeof value === 'object' ? value : null;
}

/**
 * One rule: each field the server sent, else the built-in value of that field.
 * @template {keyof InputRules} K
 * @param {K} name
 * @returns {InputRules[K]}
 */
export function inputRule(name) {
    const fallback = FALLBACK_INPUT_RULES[name];
    const rule = served()?.[name];
    if (!rule || typeof rule !== 'object') return fallback;
    /** @type {Record<string, any>} */
    const merged = { ...fallback };
    for (const [key, value] of Object.entries(rule)) {
        if (value !== null && value !== undefined) merged[key] = value;
    }
    return /** @type {InputRules[K]} */ (merged);
}

/** @type {Map<string, RegExp | null>} */
const compiled = new Map();

/**
 * A published pattern as a RegExp (the patterns are ECMAScript, with the `u` flag); null when this
 * browser cannot compile it, so the check is left to the server.
 * @param {string} pattern
 * @returns {RegExp | null}
 */
export function rulePattern(pattern) {
    if (!compiled.has(pattern)) {
        let re = null;
        try {
            re = new RegExp(pattern, 'u');
        } catch (e) {
            console.error('Cannot compile the input rule pattern', pattern, e);
        }
        compiled.set(pattern, re);
    }
    return compiled.get(pattern) ?? null;
}

/**
 * Whether `value` matches the pattern (a pattern the browser cannot compile lets everything through).
 * @param {string} pattern @param {string} value
 */
export function matchesRule(pattern, value) {
    const re = rulePattern(pattern);
    return re ? re.test(value) : true;
}

// ---- User and role names -----------------------------------------------------

/** The user and role name rule as a form shows it (helper text). */
export function nameDescription() {
    return inputRule('name').description;
}

/**
 * Whether `value` follows the user and role name rule: the published pattern, as written (the form
 * trims what the user typed first, the server does not). The case is never changed.
 * @param {string|null|undefined} value
 */
export function isName(value) {
    return typeof value === 'string' && matchesRule(inputRule('name').pattern, value);
}

/**
 * The refusal of a name, in the words of the Registry's own 400 (`NameRules.InvalidMessage`), so the
 * form shows the same rule text before submit as the server after it.
 * @param {string} kind  "User name", "Role name"
 */
export function invalidNameMessage(kind) {
    return `${kind} is invalid: use ${nameDescription()}`;
}

/**
 * What is wrong with the user name of a new user, or null. Required; the rule of the Registry
 * (lowercase letters and digits). A user an external provider signs in has the wider Identity set,
 * and is never created here.
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
export function userNameProblem(value) {
    if (typeof value !== 'string' || value.trim() === '') return 'Enter a username.';
    return isName(value.trim()) ? null : invalidNameMessage('User name');
}

/**
 * What is wrong with the name of a new role, or null: the user name rule.
 * @param {string|null|undefined} value
 * @returns {string|null}
 */
export function roleNameProblem(value) {
    if (typeof value !== 'string' || value.trim() === '') return 'Enter a role name.';
    return isName(value.trim()) ? null : invalidNameMessage('Role name');
}

// ---- E-mail ---------------------------------------------------------------------------------

/** The e-mail rule as a form shows it (helper text). */
export function emailDescription() {
    return inputRule('email').description;
}

/**
 * The pre-check of one e-mail address: the published pattern on the trimmed value (the server
 * trims it too). It is looser than the server's parser, which decides.
 * @param {string|null|undefined} value
 */
export function isEmail(value) {
    if (typeof value !== 'string') return false;
    return matchesRule(inputRule('email').pattern, value.trim());
}

/**
 * What is wrong with an e-mail field, or null. A blank one is fine when the field is optional.
 * @param {string|null|undefined} value
 * @param {{ optional?: boolean }} [options]
 * @returns {string|null}
 */
export function emailProblem(value, { optional = true } = {}) {
    const blank = typeof value !== 'string' || value.trim() === '';
    if (blank && optional) return null;
    if (isEmail(value)) return null;
    const rule = inputRule('email');
    return rule.message || `The e-mail address is not valid: enter ${rule.description}`;
}

// ---- Entry names ----------------------------------------------------------------------------

/** The entry name rule as a form shows it. */
export function entryNameDescription() {
    return inputRule('entryName').description;
}

/** @param {string} s */
const asciiLower = s => s.replace(/[A-Z]/g, c => c.toLowerCase());

/**
 * Whether `name` is a published reserved name: one reserved in every folder (any ASCII letter case)
 * or, at the root of the dataset, a root reserved name (as written). The aliases libddb also
 * reserves (".ddb.", "DDB~1") are left to the server.
 * @param {string|null|undefined} name
 * @param {{ atRoot?: boolean }} [options]  atRoot: the entry is at the root of the dataset
 */
export function isReservedEntryName(name, { atRoot = false } = {}) {
    if (typeof name !== 'string') return false;
    const rule = inputRule('entryName');
    const lower = asciiLower(name);
    if ((rule.reservedNames || []).some(r => asciiLower(r) === lower)) return true;
    return atRoot && (rule.rootReservedNames || []).includes(name);
}

/**
 * Whether `name` is one entry name the Registry accepts: the published pattern and not a reserved
 * name (isReservedEntryName).
 * @param {string|null|undefined} name
 * @param {{ atRoot?: boolean }} [options]  atRoot: the entry is at the root of the dataset
 */
export function isEntryName(name, { atRoot = false } = {}) {
    if (typeof name !== 'string') return false;
    if (!matchesRule(inputRule('entryName').pattern, name)) return false;
    return !isReservedEntryName(name, { atRoot });
}

// ---- "Already exists" ---------------------------------------------------------------

/**
 * The one "already exists" message, for `name`.
 * @param {string} name
 */
export function nameClashMessage(name) {
    return inputRule('nameClash').message.replace('{name}', () => String(name));
}

/**
 * Whether two names in one folder are the same name for the Registry (it ignores letter case).
 * @param {string|null|undefined} a @param {string|null|undefined} b
 */
export function namesClash(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    return inputRule('nameClash').caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * A name for a new entry that no sibling has: `name` itself when it is free, else
 * `<stem> (<n>).<ext>` with the lowest free n of 2 or more, put before the last extension
 * ("a.b.tif" -> "a.b (2).tif"), or `<name> (<n>)` for a name without one (a leading dot, as in
 * ".env", is not an extension). Names are compared by the Registry's letter case rule (namesClash).
 * @param {string} name  one entry name, without its folder
 * @param {Iterable<string|null|undefined>} siblings  the names of the entries of the folder
 * @returns {string}
 */
export function freeName(name, siblings) {
    const taken = [...siblings].filter(s => typeof s === 'string');
    const isTaken = (/** @type {string} */ candidate) => taken.some(s => namesClash(s, candidate));
    if (!isTaken(name)) return name;

    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 2; ; n++) {
        const candidate = `${stem} (${n})${ext}`;
        if (!isTaken(candidate)) return candidate;
    }
}

/**
 * The names of the entries of a folder, from the entries (paths, or objects with a `path`) of a
 * listing: the entries whose parent is `folder`.
 * @param {Iterable<string | { path?: string } | null | undefined>} entries
 * @param {string} folder  the dataset path of the folder ('' for the root)
 * @returns {string[]}
 */
export function namesInFolder(entries, folder) {
    /** @type {string[]} */
    const names = [];
    for (const entry of entries ?? []) {
        const path = typeof entry === 'string' ? entry : entry?.path;
        if (typeof path !== 'string' || path === '') continue;
        const slash = path.lastIndexOf('/');
        const parent = slash < 0 ? '' : path.slice(0, slash);
        if (parent === folder) names.push(path.slice(slash + 1));
    }
    return names;
}

/**
 * What is wrong with the name of an entry that a dialog creates or renames to, or null: blank, a '/' or '\\' (the Hub dialogs take one name, not a path), a name
 * that the published entry name rule refuses, and a sibling that holds the name (the Registry's
 * case rule), in the Registry's words ("A file or folder named '<name>' already exists in
 * this folder"). The name is checked as typed after the spaces around it are dropped.
 * @param {string|null|undefined} name
 * @param {Iterable<string | { path?: string } | null | undefined>} [siblings]  the entries of the
 *   listing (paths or objects with a `path`); the ones in the folder of the new name count
 * @param {{ selfPath?: string|null, folder?: string|null, label?: string }} [options]
 *   selfPath: the entry that is renamed (it is not its own sibling; the folder of the name is its
 *   folder); folder: the folder of a new entry ('' for the root); label: what the name is of, in
 *   the refusal of a '/' ("Folder", default "Names" as "Names cannot contain /")
 * @returns {string|null}
 */
export function entryNameProblem(name, siblings = [], { selfPath = null, folder = null, label = '' } = {}) {
    const text = typeof name === 'string' ? name.trim() : '';
    if (text === '') return 'Enter a name';
    const subject = label ? `${label} names` : 'Names';
    if (text.includes('/')) return `${subject} cannot contain /`;
    if (text.includes('\\')) return `${subject} cannot contain \\`;

    const parent = folder ?? (selfPath && selfPath.includes('/') ? selfPath.slice(0, selfPath.lastIndexOf('/')) : '');
    if (!isEntryName(text, { atRoot: parent === '' })) return `The name is not valid: use ${entryNameDescription()}`;

    const own = selfPath ? selfPath.slice(selfPath.lastIndexOf('/') + 1) : null;
    const clash = namesInFolder(siblings, parent).find(sibling => namesClash(sibling, text) && sibling !== own);
    return clash === undefined ? null : nameClashMessage(clash);
}

/**
 * What is wrong with the folder path a dialog takes as a destination, or null: a path from the root of the dataset, with
 * '/' as the separator, with no '.', '..' or empty folder name and no reserved name (the rules the server applies to a
 * path it creates). A blank path is the root of the dataset, which is fine.
 * @param {string|null|undefined} path
 * @returns {string|null}
 */
export function folderPathProblem(path) {
    const raw = (path || '').trim();
    if (raw === '') return null;
    if (raw.startsWith('/') || raw.startsWith('\\')) return 'Path must be relative (cannot start with a slash).';
    if (raw.includes('\\')) return 'Use forward slashes (/) as the folder separator.';
    const segments = raw.split('/');
    if (segments.some(s => s === '.' || s === '..')) return 'Path cannot contain "." or ".." segments.';
    if (segments.some(s => s.trim().length === 0)) return 'Path cannot contain empty folder names.';
    // A folder name the Registry reserves (".ddb" in any folder, ".uploads" at the root: the published entry name rule) is
    // refused here, so a dialog never offers to create it. The other spellings a file system opens as ".ddb" (".ddb.",
    // "DDB~1") are refused by the server with the rule of libddb when the task is submitted
    const reserved = segments.find((s, i) => isReservedEntryName(s, { atRoot: i === 0 }));
    return reserved === undefined ? null : `"${reserved}" is a reserved folder name: choose another destination.`;
}

// ---- Cron -----------------------------------------------------------------------------------

/** The cron rule as a form shows it. */
export function cronDescription() {
    return inputRule('cron').description;
}

/**
 * The fields of a cron expression: the fewest and the most (5 or 6; a leading seconds field is
 * accepted).
 * @returns {{ min: number, max: number }}
 */
export function cronFieldCount() {
    const rule = inputRule('cron');
    return { min: rule.minFields, max: rule.maxFields };
}

/** The words that switch a scheduled job off. */
export function cronDisableWords() {
    return [...inputRule('cron').disableWords];
}

/**
 * Whether a cron value is one of the macros (the whole value, in any case, spaces around it ignored).
 * @param {string|null|undefined} value
 */
export function isCronMacro(value) {
    if (typeof value !== 'string') return false;
    const word = value.trim().toLowerCase();
    return inputRule('cron').macros.some(m => m.toLowerCase() === word);
}

/**
 * Whether a cron value switches the job off (one of the words, in any case, spaces around it ignored).
 * @param {string|null|undefined} value
 */
export function isCronDisableWord(value) {
    if (typeof value !== 'string') return false;
    const word = value.trim().toLowerCase();
    return inputRule('cron').disableWords.some(w => w.toLowerCase() === word);
}

// ---- Latin letter or digit in a name ------------------------------------------------

/** The Latin letter rule as a form shows it. */
export function latinNameDescription() {
    return inputRule('latinName').description;
}

/**
 * Whether a name keeps a Latin letter or a digit once its accents are dropped (the published
 * normalization, then no combining mark), which a slug made from it needs.
 * @param {string|null|undefined} name
 */
export function hasLatinLetterOrDigit(name) {
    if (typeof name !== 'string' || name === '') return false;
    const rule = inputRule('latinName');
    let normalized;
    try {
        normalized = name.normalize(/** @type {'NFD'} */ (rule.normalization || 'NFD'));
    } catch {
        // A form this browser does not know: the one the slug generator applies
        normalized = name.normalize('NFD');
    }
    return matchesRule(rule.pattern, normalized.replace(/\p{Mn}/gu, ''));
}

/**
 * What is wrong with an organization or dataset name by the Registry's rule, or null: the name, or
 * the slug the user enters, needs a Latin letter or a digit.
 * @param {string|null|undefined} name
 * @param {{ slug?: string|null, withSlugField?: boolean }} [options]
 *   slug: the slug the user entered; withSlugField: the form has a slug field (it picks the message)
 * @returns {string|null}
 */
export function latinNameProblem(name, { slug = null, withSlugField = true } = {}) {
    if (hasLatinLetterOrDigit(name) || hasLatinLetterOrDigit(slug)) return null;
    const rule = inputRule('latinName');
    return withSlugField ? rule.message : rule.messageWithoutSlug;
}

// ---- Length of names and descriptions -------------------------------------------

/** The limits of the name of an organization or a dataset: `{ min, max }`. */
export function displayNameLimits() {
    const rule = inputRule('displayName');
    return { min: rule.minLength ?? 1, max: rule.maxLength ?? 256 };
}

/** The longest description of an organization. */
export function descriptionMaxLength() {
    return inputRule('descriptionText').maxLength ?? 2000;
}

/**
 * What is wrong with the length of a name, or null (the published limits; the message is the
 * Registry's own).
 * @param {string|null|undefined} name
 * @returns {string|null}
 */
export function displayNameLengthProblem(name) {
    if (typeof name !== 'string') return null;
    return name.length > displayNameLimits().max ? inputRule('displayName').message : null;
}

/**
 * What is wrong with the length of a description, or null.
 * @param {string|null|undefined} text
 * @returns {string|null}
 */
export function descriptionLengthProblem(text) {
    if (typeof text !== 'string') return null;
    return text.length > descriptionMaxLength() ? inputRule('descriptionText').message : null;
}
