// @ts-check
/**
 * Writes some keys of the address bar's query (or its hash) without a navigation, leaving the
 * rest of the address (other keys and their order, hash) as it is, and reads the address back.
 *
 * Without a navigation the router's route (`$route.query`, `.hash`, `.fullPath`) keeps the
 * address of its last navigation, so a navigation that keeps the rest of the address builds its
 * location from currentLocation() / currentPath(), never from the route: that would put back
 * what was written here since.
 */
import { parseQuery } from 'vue-router';

/** @param {string} segment  one `key=value` piece of a query */
function keyOf(segment) {
    const raw = segment.split('=')[0];
    try {
        return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
        return raw;
    }
}

/**
 * The query string for `search` with `updates` applied: a key is replaced where it first appears
 * (other occurrences are dropped) or appended at the end when it was not there.
 * @param {string} search  location.search, with or without the leading "?"
 * @param {Record<string, string|string[]|null>} updates  null or an empty array removes a key; an array repeats it
 * @returns {string}  without the leading "?"
 */
export function applyQueryUpdates(search, updates) {
    const pending = new Map(Object.entries(updates).map(([key, value]) => {
        const values = value === null ? [] : Array.isArray(value) ? value : [value];
        return [key, values.map(v => `${encodeURIComponent(key)}=${encodeURIComponent(v)}`)];
    }));
    const done = new Set();
    /** @type {string[]} */
    const out = [];
    for (const segment of search.replace(/^\?/, '').split('&')) {
        if (!segment) continue;
        const key = keyOf(segment);
        if (!pending.has(key)) {
            out.push(segment);
        } else if (!done.has(key)) {
            done.add(key);
            out.push(...(pending.get(key) ?? []));
        }
    }
    for (const [key, segments] of pending) {
        if (!done.has(key)) out.push(...segments);
    }
    return out.join('&');
}

/**
 * The parts of an address inside the app, each as it is written there (nothing is decoded).
 * @param {string} address  path, query and hash, as currentPath gives it
 * @returns {{ path: string, search: string, hash: string }}  search and hash with their "?" and "#", empty when absent
 */
export function splitAddress(address) {
    const [, path, search = '', hash = ''] = /** @type {RegExpExecArray} */ (/^([^?#]*)(\?[^#]*)?(#[^]*)?$/.exec(address));
    return { path, search, hash };
}

/**
 * Puts `url` in place of the current address; nothing happens when it is the same.
 * The router keeps the address it believes it is at in the history state (`current`), so that is
 * written too, with the rest of its state: a later navigation or back then starts from this
 * address, not the old one (with no state, the router writes back the address of its last
 * navigation when it next pushes).
 * An entry with no state stays without one (the address is written before the router is made,
 * main.js): the router fills in its state (`position` among it) only when it finds none, and
 * without `position` it cannot tell how far a back or forward went.
 * @param {string} url  path, query and hash
 */
function replaceAddress(url) {
    if (url === currentPath()) return;
    const state = window.history.state;
    window.history.replaceState(state ? { ...state, current: url } : null, '', url);
}

/**
 * Replaces these keys of the current address; nothing happens when the address would not change.
 * @param {Record<string, string|string[]|null>} updates
 */
export function replaceQueryKeys(updates) {
    const { pathname, search, hash } = window.location;
    const next = applyQueryUpdates(search, updates);
    replaceAddress(`${pathname}${next ? `?${next}` : ''}${hash}`);
}

/**
 * Replaces the hash of the current address, keeping its path and query.
 * @param {string} hash  with or without the leading "#"; empty removes it
 */
export function replaceHash(hash) {
    const { pathname, search } = window.location;
    const fragment = hash.replace(/^#/, '');
    replaceAddress(`${pathname}${search}${fragment ? `#${fragment}` : ''}`);
}

/**
 * A navigation whose hash stays as it is written. The router encodes the `%` of a hash again, or, for an address given as
 * text, keeps the hash decoded and leaves its `&` and `+` as they are: a hash that holds several values
 * (libs/map/vizParamsHash) would arrive changed or cut. The address is put right as soon as the router has written it,
 * before the page that comes is set up; that page reads the hash from the address bar, not from the route.
 * @template T
 * @param {Pick<import('vue-router').Router, 'afterEach'>} router
 * @param {string} hash  as it has to be in the address
 * @param {(to: import('vue-router').RouteLocationNormalized) => boolean} isTarget  whether a navigation that ends is this
 *   one: another one can end first, and has a hash of its own
 * @param {() => Promise<T> | T} navigate
 * @returns {Promise<T>}  what `navigate` gives
 */
export async function keepHash(router, hash, isTarget, navigate) {
    const stop = router.afterEach((to, from, failure) => {
        if (!failure && isTarget(to)) replaceHash(hash);
    });
    try {
        return await navigate();
    } finally {
        stop();
    }
}

/**
 * router.replace to an address whose hash stays as it is written (keepHash).
 * @param {import('vue-router').Router} router
 * @param {string} address  path, query and hash
 * @param {import('vue-router').HistoryState} [state]  for the history entry
 * @returns {ReturnType<import('vue-router').Router['replace']>}
 */
export async function replaceRoute(router, address, state) {
    const { path, hash } = splitAddress(address);
    return keepHash(router, hash, to => to.path === path, () => {
        if (!state) return router.replace(address);
        const target = router.resolve(address);
        return router.replace({ path: target.path, query: target.query, hash: target.hash, state });
    });
}

/**
 * Replaces the path of the current address, keeping its query and hash. For an address the router would call the same
 * one (`a+b` and `a%2Bb`, `100%` and `100%25` give the same route params, so `router.replace` to the other spelling is a
 * duplicate navigation that does nothing): it is written the way replaceQueryKeys writes, with the router's state kept.
 * @param {string} path  the new path, already encoded
 */
export function replacePath(path) {
    const { search, hash } = window.location;
    replaceAddress(`${path}${search}${hash}`);
}

/**
 * What a page keeps in the browser's history entry under `key` (it survives a reload of the tab
 * and a step back to the entry), or undefined.
 * @param {string} key
 * @returns {any}
 */
export function readHistoryState(key) {
    const state = window.history.state;
    return state && typeof state === 'object' ? state[key] : undefined;
}

/**
 * Keeps `value` in the history entry under `key` without changing the address or adding an entry.
 * Every other key stays, the router's own among them (it reads `current`, `back` and `position`
 * from there). `undefined` or null removes the key. The value must be cloneable by the
 * browser (plain data).
 * @param {string} key
 * @param {any} value
 */
export function writeHistoryState(key, value) {
    const next = { ...(window.history.state && typeof window.history.state === 'object' ? window.history.state : {}) };
    const had = key in next;
    delete next[key];
    if (value === undefined || value === null) {
        if (had) window.history.replaceState(next, '');
        return;
    }
    window.history.replaceState({ ...next, [key]: value }, '');
}

/** The address bar as an in-app path (path, query and hash), as a route's fullPath. */
export function currentPath() {
    const { pathname, search, hash } = window.location;
    return `${pathname}${search}${hash}`;
}

/**
 * The query and the hash of the address bar as a router location, with `updates` applied as
 * replaceQueryKeys applies them; the query is parsed as the router parses one. It has no path,
 * so a navigation to it stays on the current route.
 * @param {Record<string, string|string[]|null>} [updates]
 * @returns {{ query: import('vue-router').LocationQuery, hash: string }}
 */
export function currentLocation(updates = {}) {
    const { search, hash } = window.location;
    return { query: parseQuery(applyQueryUpdates(search, updates)), hash };
}
