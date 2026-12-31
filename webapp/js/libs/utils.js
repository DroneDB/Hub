import { formatBytes, formatTimeAgo } from './format';

/** The page part of the title, as the page last set it */
let pageTitle = null;
/** The name of the brand the page shows in place of the installation's */
let brandName = null;
/** The brand of the page is not known yet: the title names none */
let brandUnknown = false;

const titleSuffix = () => brandName || HubOptions.appName || "DroneDB";
const titleOf = title => (brandUnknown ? title : `${title} - ${titleSuffix()}`);

export function setTitle(title) {
    pageTitle = title;
    document.title = titleOf(title);
}

/**
 * Names the pages after the brand `name`, after the installation again (null), or after nobody while the brand is not
 * known yet (`unknown`).
 * @param {string|null} name @param {boolean} [unknown]
 */
export function setTitleBrand(name, unknown = false) {
    if (!name && !brandName && unknown === brandUnknown) return;
    brandName = name || null;
    brandUnknown = unknown;
    if (pageTitle) document.title = titleOf(pageTitle);
    else if (!unknown) document.title = titleSuffix();
}

/** decodeURIComponent that keeps the text as it is when it is not valid percent-encoding (a raw `%` in a value). @param {string} text */
function decodeCookiePart(text) {
    try {
        return decodeURIComponent(text);
    } catch {
        return text;
    }
}

/**
 * The value of cookie `key`, decoded. A pair is cut at its FIRST `=` only: a value may hold more (a URL
 * with a query string), and so may the encoded form of one a server wrote with `setcookie`.
 * @param {string} key
 * @returns {string|undefined}
 */
export function getCookie(key) {
    const cobj = document.cookie
        .split(';')
        .filter(v => v.includes('='))
        .reduce((acc, pair) => {
            const at = pair.indexOf('=');
            acc[decodeCookiePart(pair.slice(0, at).trim())] = decodeCookiePart(pair.slice(at + 1).trim());
            return acc;
        }, /** @type {Record<string, string>} */ ({}));
    return cobj[key];
}

export function queryParams(location) {
    let params = {};
    let paramsRaw = (location.search.replace("?", "").match(/([^&=]+)=?([^&]*)/g) || []);
    for (let i in paramsRaw) {
        let parts = paramsRaw[i].split("=");
        if (parts[1] !== undefined) {
            params[parts[0]] = parts[1];
        }
    }
    return params;
};

export function inIframe() {
    try {
        return window.self !== window.top;
    } catch {
        return true;
    }
}

export function clone(obj) {
    if (typeof obj === 'undefined') return undefined;
    try {
        return JSON.parse(JSON.stringify(obj));
    } catch (e) {
        console.error('Clone failed:', e);
        return undefined;
    }
}

/**
 * Format bytes to human-readable string using binary units (1 KB = 1024 bytes): formatBytes of
 * libs/format.js, the one definition.
 * @param {number} bytes - The number of bytes
 * @param {number} [decimals=2] - At most this many decimals
 * @returns {string} Formatted size string (e.g., "1.5 MB")
 */
export function bytesToSize(bytes, decimals = 2) {
    return formatBytes(bytes, { decimals });
}

/** Relative time ("5 minutes ago"): formatTimeAgo of libs/format.js, the one definition. */
export { formatTimeAgo };

/**
 * The millisecond timestamp of a date the server sent (an ISO string).
 * @param {unknown} value
 * @returns {number|null} null when there is no date or it is not one (a date that is unknown, not 1970)
 */
export function parseTimestamp(value) {
    if (typeof value !== 'string' || !value) return null;
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
}
/* Is currently in full screen or not */
export function isFullScreenCurrently() {
    const fse = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement || null;

    // If no element is in full-screen
    return fse !== null;
}

// The standard method first, then the prefixed ones of older browsers
const REQUEST_FULLSCREEN = ['requestFullscreen', 'requestFullScreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen', 'mozRequestFullScreen', 'msRequestFullscreen', 'msRequestFullScreen'];

/** The element's method that makes it full screen, or null. @param {Element} element */
function requestFullScreenMethod(element) {
    const name = REQUEST_FULLSCREEN.find(n => typeof element[n] === 'function');
    return name ? element[name] : null;
}

export function supportsFullScreen() {
    return !!requestFullScreenMethod(document.body);
}

// https://stackoverflow.com/a/7525760
export function requestFullScreen(element) {

    if (typeof element === 'undefined') {
        element = document.body; // Make the body go full screen.
    }

    const requestMethod = requestFullScreenMethod(element);

    if (requestMethod) { // Native full screen.
        const result = requestMethod.call(element);
        // The standard method returns a promise, rejected when the browser refuses (no user gesture, a policy)
        if (result && typeof result.catch === 'function') {
            result.catch(e => console.warn('Full screen was refused:', e));
        }
    } else if (typeof window.ActiveXObject !== "undefined") { // Older IE.
        var wscript = new window.ActiveXObject("WScript.Shell");
        if (wscript !== null) {
            wscript.SendKeys("{F11}");
        }
    }
}

// https://stackoverflow.com/a/7525760
export function exitFullScreen() {

    // Supports most browsers and their versions.
    var exitMethod = document.exitFullscreen || document.webkitExitFullscreen || document.mozExitFullscreen || document.msExitFullscreen;

    if (exitMethod) { // Native full screen.
        exitMethod.call(document);
    } else {
        console.warn("Cannot find suitable exitFullscreen call");
    }
}

/**
 * Shows `element` in full screen, or leaves full screen when the page already shows an element in it.
 * @param {Element} [element] the body when none is given
 */
export function toggleFullScreen(element) {
    if (isFullScreenCurrently()) exitFullScreen();
    else requestFullScreen(element);
}

// https://stackoverflow.com/a/53486112
export function debounce(fn, delay) {
    var timeoutID = null;
    return function () {
        clearTimeout(timeoutID);
        var args = arguments;
        var that = this;
        timeoutID = setTimeout(function () {
            fn.apply(that, args);
        }, delay);
    };
}

export function sortObjectKeys(unorderedObj) {
    if (!unorderedObj || typeof unorderedObj !== 'object') return unorderedObj;
    return Object.keys(unorderedObj).sort().reduce(
        (obj, key) => {
            obj[key] = unorderedObj[key];
            return obj;
        }, {});
}