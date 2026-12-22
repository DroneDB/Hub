// @ts-check
/**
 * The slug rule of the Registry (`SlugRules`), as `GET /sys/features` publishes it
 * in `inputRules.slug`: the pattern, the limits and the description. Every Hub form that takes or
 * makes a slug checks it here and shows the same text the Registry answers with.
 * A Registry that does not publish the rule gets the built-in copy of libs/nameRules.js.
 *
 * It is also the one slug generator: `slugFromName` gives what the Registry's
 * `ToSlug` gives (the shared test cases `toSlug` in __vectors__/input-rules.json run against both),
 * `suggestSlug` is what a form proposes for a name, and `uniqueSlug` adds the `-<n>` suffix of a
 * taken slug within the limits (`SlugSuffix.Candidate`).
 */

import { inputRule, matchesRule, hasLatinLetterOrDigit, displayNameLimits } from '@/libs/nameRules';

/** The slug rule (pattern, minLength, maxLength, description, message). */
export function slugRule() {
    return inputRule('slug');
}

/** The slug rule as a form shows it (helper text). */
export function slugDescription() {
    return slugRule().description;
}

/**
 * Whether the Registry accepts `slug` as a slug: its length is within the limits and it matches
 * the published pattern.
 * @param {string|null|undefined} slug
 */
export function isValidSlug(slug) {
    if (typeof slug !== 'string') return false;
    const rule = slugRule();
    if (rule.minLength != null && slug.length < rule.minLength) return false;
    if (rule.maxLength != null && slug.length > rule.maxLength) return false;
    return matchesRule(rule.pattern, slug);
}

/**
 * What is wrong with a slug, or null: the message the Registry answers with
 * (`SlugRules.InvalidMessage`: "<kind> slug is invalid: <description>"), or, for a slug in
 * `forbidden` (the slugs that exist), `taken` (what to say, default "A <kind> with this slug
 * already exists").
 * @param {string|null|undefined} slug
 * @param {string | { kind?: string, forbidden?: Iterable<string>, taken?: string }} [options]
 *   what the slug names ('Dataset', 'Organization'), or `{ kind, forbidden, taken }`
 * @returns {string|null}
 */
export function slugProblem(slug, options = 'The') {
    const { kind = 'The', forbidden = [], taken = '' } = typeof options === 'string' ? { kind: options } : options;
    if (!isValidSlug(slug)) {
        const rule = slugRule();
        return rule.message || `${kind} slug is invalid: ${rule.description}`;
    }
    if (slug && [...forbidden].includes(slug)) return taken || (kind === 'The' ? 'This slug already exists' : `A ${kind.toLowerCase()} with this slug already exists`);
    return null;
}

/**
 * What a slug field keeps of what the user types or pastes: the ASCII capitals lowercased, as
 * `slugFromName` does, and nothing else changed (one character for one, so the caret stays where it
 * was). "QA-One" is "qa-one"; any other character the rule refuses stays, for the field to say why.
 * @param {string} text
 * @returns {string}
 */
export function lowercaseSlugCapitals(text) {
    return text.replace(/[A-Z]/g, c => c.toLowerCase());
}

/**
 * `v-slug-input` on a slug field (an `<InputText>` or an `<input>`): the ASCII capitals the user types
 * or pastes become lowercase in the field itself (`lowercaseSlugCapitals`), with the caret kept,
 * before the field's own `input` handler reads the value, so `v-model` and a form get the slug the
 * Registry accepts. It listens in the capture phase, which runs first at the input. Text an input method
 * is still composing is left alone.
 */
export const vSlugInput = {
    /** @param {HTMLElement & { _slugInput?: (event: Event) => void }} el */
    mounted(el) {
        const input = el instanceof HTMLInputElement ? el : el.querySelector('input');
        if (!input) return;
        /** @param {Event} event */
        const onInput = event => {
            if (/** @type {InputEvent} */ (event).isComposing) return;
            const lowered = lowercaseSlugCapitals(input.value);
            if (lowered === input.value) return;
            const { selectionStart, selectionEnd } = input;
            input.value = lowered;
            if (selectionStart != null && selectionEnd != null) input.setSelectionRange(selectionStart, selectionEnd);
        };
        input.addEventListener('input', onInput, { capture: true });
        el._slugInput = onInput;
    },
    /** @param {HTMLElement & { _slugInput?: (event: Event) => void }} el */
    beforeUnmount(el) {
        const input = el instanceof HTMLInputElement ? el : el.querySelector('input');
        if (input && el._slugInput) input.removeEventListener('input', el._slugInput, { capture: true });
        delete el._slugInput;
    }
};

/** The letters NFD leaves whole, as the Registry's ToSlug transliterates them. */
const TRANSLITERATIONS = { 'ø': 'o', 'æ': 'ae', 'ß': 'ss', 'ẞ': 'ss', 'ł': 'l' };

/**
 * The slug the Registry's `ToSlug` makes of a name, character for character: the spaces around the
 * name are dropped, accents are dropped by NFD, ø, æ, ß and ł are transliterated, ASCII capitals
 * are lowercased, anything but [a-z0-9_-] is a dash, a run of dashes is one, a slug that starts
 * with '-' or '_' gets a '0' first, it is cut to the maximum length, a trailing '-' or '_' is
 * dropped and it is padded with '0' to the minimum length. A name that has no Latin
 * letter or digit gives the internal fallback ("00"), which a form never proposes
 * (`suggestSlug`).
 * @param {string|null|undefined} name
 * @returns {string}  '' for a blank name
 */
export function slugFromName(name) {
    if (typeof name !== 'string' || name.trim() === '') return '';
    const { minLength, maxLength } = limits();
    let slug = '';
    let previousDash = false;
    for (const ch of name.trim().normalize('NFD')) {
        if (/\p{Mn}/u.test(ch)) continue;
        const lower = ch.toLowerCase();
        const piece = TRANSLITERATIONS[lower] ?? (ch >= 'A' && ch <= 'Z' ? lower : ch);
        for (const c of piece) {
            const out = /^[a-z0-9_-]$/.test(c) ? c : '-';
            if (out === '-') {
                if (previousDash) continue;
                previousDash = true;
            } else {
                previousDash = false;
            }
            if (slug.length < maxLength) slug += out;
        }
        if (slug.length >= maxLength) break;
    }
    if (slug === '') return '0'.repeat(minLength);
    if (slug[0] === '-' || slug[0] === '_') slug = '0' + slug;
    if (slug.length > maxLength) slug = slug.slice(0, maxLength);
    slug = slug.replace(/[-_]+$/, '');
    return slug.padEnd(minLength, '0');
}

/**
 * The slug the former rule of the Registry (`ToLegacySlug`) made of a user name, which kept a '-' or '_' at the end:
 * "ops." gave "ops-", where `slugFromName` gives "ops". Only to find an organization made with it, never to make a new
 * slug. A user name has only ASCII letters, digits and -._@+, so there are no accents to drop.
 * @param {string} userName
 * @returns {string}
 */
export function formerSlugFromName(userName) {
    const { minLength, maxLength } = limits();
    const slug = userName.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^(?=[-_])/, '0');
    return slug.slice(0, maxLength).padEnd(minLength, '0');
}

/**
 * The slug a form proposes for a name: `slugFromName`, or '' when the name has no Latin letter or
 * digit, so the user has to enter one.
 * @param {string|null|undefined} name
 * @returns {string}
 */
export function suggestSlug(name) {
    return hasLatinLetterOrDigit(name) ? slugFromName(name) : '';
}

/**
 * The first free slug: `base` itself, else `<base>-<n>` with the lowest free n of 2 or more. The
 * suffix replaces the end of the base, so the result keeps to the maximum length: the base is cut
 * to the maximum minus the suffix, and a trailing '-' or '_' is dropped before the suffix, as
 * `SlugSuffix.Candidate` of the Registry does.
 * @param {string|null|undefined} base
 * @param {Iterable<string>} taken  the slugs that exist
 * @returns {string}  '' for no base
 */
export function uniqueSlug(base, taken) {
    if (!base) return '';
    const used = new Set(taken);
    if (!used.has(base)) return base;
    const { maxLength } = limits();
    for (let n = 2; ; n++) {
        const suffix = `-${n}`;
        const cut = base.slice(0, Math.max(0, maxLength - suffix.length)).replace(/[-_]+$/, '');
        const candidate = (cut || '0') + suffix;
        if (!used.has(candidate)) return candidate;
    }
}

/**
 * The first free slug and the name that goes with it: when `uniqueSlug` adds the suffix `-<n>`, the name
 * gets ' (<n>)' at its end, with the same n, so that a second import of a dataset has a different name too ('Aukerman'
 * and 'aukerman' become 'Aukerman (2)' and 'aukerman-2'). The name is cut to make room for the suffix within the
 * name limit.
 * @param {string|null|undefined} name  the suggested name
 * @param {string|null|undefined} baseSlug  the slug that goes with it
 * @param {Iterable<string>} taken  the slugs that exist
 * @returns {{ name: string, slug: string }}
 */
export function uniqueNameAndSlug(name, baseSlug, taken) {
    const slug = uniqueSlug(baseSlug, taken);
    const text = name ?? '';
    if (!slug || slug === baseSlug) return { name: text, slug };

    const n = /-(\d+)$/.exec(slug)?.[1];
    if (!n || !text.trim()) return { name: text, slug };

    const suffix = ` (${n})`;
    return { name: text.trim().slice(0, Math.max(0, displayNameLimits().max - suffix.length)).trimEnd() + suffix, slug };
}

/** The length limits of a slug. */
function limits() {
    const rule = slugRule();
    return { minLength: rule.minLength ?? 2, maxLength: rule.maxLength ?? 128 };
}
