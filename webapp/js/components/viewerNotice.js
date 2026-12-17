// @ts-check
/**
 * The props of ViewerNotice (components/ViewerNotice.vue), for a viewer that passes a notice on to the one that shows
 * it: the severity, the text, one action and how to close it.
 *
 * @typedef {object} ViewerNoticeProps
 * @property {string} [severity]  info, warn or error
 * @property {string} text
 * @property {{ label: string, run: () => void } | null} [action]
 * @property {(() => void) | null} [dismiss]
 */
export {};
