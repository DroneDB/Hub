// @ts-check
/**
 * nodeAnswers - what the processing node screens show after they asked the Registry to ask a node: the result of a
 * test or a save (the node took the token, or the reason the Registry stored), and the sentence of a refusal (a 429
 * says how long to wait, any other refusal says what the Registry said), and where a refusal goes in a form (under
 * the field it names, else in the form). One module, so the organization settings, the picker of the photogrammetry
 * window and the token dialog answer in the same words.
 */
import { waitText } from '@/libs/http/retryAfter';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import { NODE_NOT_VERIFIED, tooManyAttempts } from './nodeSentences';

/** The wait a 429 is said to ask when it names none (the Registry always sends Retry-After). */
const DEFAULT_RETRY_SECONDS = 10;

/**
 * @typedef {object} NodeAnswer
 * @property {'success'|'warn'|'error'} severity  the message the answer is shown in
 * @property {string} text
 */

/**
 * What a verification says: `accepted` when the node took the token, else the reason the Registry stored.
 * @param {{ verified: boolean, lastVerifyError?: string | null }} answer  what a test or a save answered
 * @param {string} accepted  the sentence of a verified node (ORG_NODE_ACCEPTED, PERSONAL_TOKEN_ACCEPTED)
 * @returns {NodeAnswer}
 */
export function verificationResult(answer, accepted) {
    return answer.verified
        ? { severity: 'success', text: accepted }
        : { severity: 'warn', text: answer.lastVerifyError || NODE_NOT_VERIFIED };
}

/**
 * The sentence of a refused request: a 429 says when to try again, any other refusal what the Registry said.
 * @param {unknown} error  what the request threw
 * @param {string} fallback  the sentence of an error that says nothing
 * @returns {string}
 */
export function refusalText(error, fallback) {
    const e = /** @type {any} */ (error);
    if (e?.status === 429) return tooManyAttempts(waitText(e.retryAfter ?? DEFAULT_RETRY_SECONDS));
    return formMessageOf(error, fallback);
}

/**
 * @typedef {object} PlacedRefusal
 * @property {Record<string, string>} fields  the message of each field the form shows one under, by field
 * @property {string} form  the form-level message: what no shown field takes ('' when every message has its field)
 */

/**
 * Where the refusal of a node form goes. A message the Registry names a field for goes under that field when the form
 * shows one there (`slots`); one whose field the form has no place for (the provider, a field that is hidden) goes to
 * the form-level message, so that no refusal is left unsaid. A refusal that names no field is the form-level message,
 * as refusalText words it.
 * @param {unknown} error  what the request threw
 * @param {readonly string[]} slots  the fields the form shows a message under
 * @param {string} fallback  the sentence of an error that says nothing
 * @returns {PlacedRefusal}
 */
export function placeRefusal(error, slots, fallback) {
    const errors = /** @type {any} */ (error)?.errors;
    const members = errors && typeof errors === 'object' && !Array.isArray(errors) ? Object.keys(errors) : [];
    const named = fieldErrorsOf(error, {}, members);
    if (!Object.keys(named).length) return { fields: {}, form: refusalText(error, fallback) };
    const shown = new Set(slots.map(slot => slot.toLowerCase()));
    const rest = Object.entries(named).filter(([member]) => !shown.has(member.toLowerCase())).map(([, message]) => message);
    return { fields: fieldErrorsOf(error, {}, [...slots]), form: rest.join(' ') };
}
