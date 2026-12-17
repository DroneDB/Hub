// @ts-check
/**
 * The <style> elements PrimeVue puts in <head>, one per component kind (dialog, button, slider...), stay for the life of
 * the page. PrimeVue (useStyle) gives each one an onload handler made inside the first component of that kind that was
 * mounted, and the scope of that handler holds the watcher of that component (and through it the component, its parents
 * and their DOM): the first dialog of a map viewer kept the whole closed viewer, its OpenLayers map and its canvases,
 * for as long as the page lived. The handler does nothing (the Hub gives PrimeVue no onLoad), so it is taken off each
 * of these elements once PrimeVue has set it.
 */

const PRIMEVUE_STYLE = 'style[data-primevue-style-id]';

/** @param {Node} node */
function releaseLoadHandler(node) {
    if (node instanceof HTMLStyleElement && node.matches(PRIMEVUE_STYLE)) node.onload = null;
}

/**
 * Takes the onload handler off PrimeVue's style elements, those in <head> now and those PrimeVue adds later.
 * PrimeVue appends the element, then names it and sets the handler, in the same task: the observer runs after it.
 * @param {Document} [doc]
 * @returns {() => void}  stops watching <head>
 */
export function releasePrimeVueStyleHandlers(doc = document) {
    const head = doc?.head;
    if (!head) return () => {};
    head.querySelectorAll(PRIMEVUE_STYLE).forEach(releaseLoadHandler);
    // lifetime: page (the style elements are added for as long as the app runs)
    const observer = new MutationObserver(records => {
        for (const record of records) record.addedNodes.forEach(releaseLoadHandler);
    });
    observer.observe(head, { childList: true });
    return () => observer.disconnect();
}
