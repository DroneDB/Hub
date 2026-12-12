// @ts-check
/**
 * Account sync of the preferences that follow the user (ACCOUNT_SECTIONS). Local storage stays
 * the source for every view; this store only moves values between it and the account:
 *
 *  - on login it loads the account's preferences: the account wins for the fields it has, a
 *    field it lacks keeps its local value and is sent (an empty account is seeded this way);
 *  - the device records what it last read from or saved to the account (SYNCED_KEY): a local value that is no longer
 *    what was recorded is a change the user made on this device since, which wins over the account and is sent; any
 *    other local value is a stale copy, which the account's newer state replaces, also when the account no longer
 *    has the field (another device reset it): the field is removed here instead of being sent back;
 *  - a local change marks its field dirty and a debounced PATCH sends the dirty sections,
 *    one request at a time, each after a read of the account (the values another device saved meanwhile are applied
 *    first, so the stale copy of a field not changed here is not sent). The server replaces a section whole, so a section is sent whole: the fields
 *    that changed and the current values of the others; a key without a value is sent as null and
 *    a section without any value as null (the account forgets it). The account's values of the fields that did not
 *    change are applied before a send (at sign-in, after a 409) also in a section that has a change waiting, so the
 *    section sent carries them. The exception is a section the
 *    server merges field by field (MERGED_SECTIONS): only the fields that changed are sent, so a
 *    device with a stale copy of the other fields cannot overwrite what another device saved.
 *
 * The local values of the synced keys belong to the account that last had a session on this device (OWNER_KEY): when
 * another account starts one, or someone signs in on a device that has no owner on record, they are removed first, so
 * that its first sign-in neither shows nor sends a previous user's settings (a custom basemap with its access token, the
 * stockpile prices). A session the page restored from storage on a device without an owner on record (one that last ran
 * a Hub that did not record it) adopts the device as it is: its values are that user's.
 * The values that only the device keeps and that are the user's own (the splat views they set up, the clipboard) go
 * when the session ends, and when another account starts one (a session can end while no page is open).
 *
 * The store is the only subscriber to the login state of the sync; it does not subscribe to
 * the client's events (the auth store does).
 */
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { useAuthStore } from '@/stores/auth';
import { useClipboardStore } from '@/stores/clipboard';
import { useNotify } from '@/composables/useNotify';
import { ACCOUNT_OWNED, ACCOUNT_SECTIONS, PREF, RENAMED_PREFS, applyAccountValue, getPref, onPrefChange, removePref, safeStorage } from '@/libs/preferences';

const ENDPOINT = '/users/preferences';
/** The device's record of whose the synced local values are (the user name of the last session). */
const OWNER_KEY = 'accountPrefsOwner';
/**
 * The device's record of the account values its local values match: "section.field" -> the account form (JSON text) of
 * the field as last read from the account or saved to it. A field missing from it was not in the account then.
 */
const SYNCED_KEY = 'accountPrefsSynced';
const SAVE_DELAY_MS = 600;

/** Section name -> its keys and the field each has in the section. @type {Map<string, { key: string, field: string }[]>} */
const SECTIONS = new Map();
for (const [key, [section, field]] of Object.entries(ACCOUNT_SECTIONS)) {
    if (!SECTIONS.has(section)) SECTIONS.set(section, []);
    SECTIONS.get(section)?.push({ key, field });
}

/**
 * Sections the server merges field by field (a missing or null field keeps the stored value). Only the
 * changed fields of these are sent; every other section is replaced whole by the server, so it is sent whole.
 */
const MERGED_SECTIONS = new Set(['notifications']);

/**
 * Pending work per section: the fields that changed, or null for the whole section (a reset, a renamed field). A
 * section the server replaces whole is sent whole either way (buildBody); the fields say which local values are newer
 * than the account's, so the account's values of the other fields are still applied (fetchAndApply).
 * @typedef {Map<string, Set<string>|null>} PendingSections
 */

/**
 * Records that `field` of section `name` (the whole section when the field is not given) is to be sent.
 * @param {PendingSections} pending @param {string} name @param {string} [field]
 */
function addPending(pending, name, field) {
    if (field === undefined) {
        pending.set(name, null);
        return;
    }
    const fields = pending.get(name);
    if (fields === null) return;
    if (fields) fields.add(field);
    else pending.set(name, new Set([field]));
}

/**
 * Whether `field` of section `name` is in `pending` (the whole section counts).
 * @param {PendingSections} pending @param {string} name @param {string} field
 */
function isPending(pending, name, field) {
    if (!pending.has(name)) return false;
    const fields = pending.get(name);
    return fields === null || !!fields?.has(field);
}

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * What of a local value goes to the account: derived or navigation data stays out.
 * @type {Record<string, (value: Record<string, any>) => unknown>}
 */
const TO_ACCOUNT = {
    // The WMS layer list is large and fetched again when the map settings need it
    [PREF.CUSTOM_BASEMAP]: config => Object.fromEntries(Object.entries(config).filter(([field]) => field !== 'wmsLayers')),
    // The position of the page (currentPage, scrollTop) is not a preference
    [PREF.ORG_PAGE]: ({ itemsPerPage, pageSizeChosen, ownedOnly, sortColumn, sortDirection, view }) => ({ itemsPerPage, pageSizeChosen, ownedOnly, sortColumn, sortDirection, view })
};

/** @param {string} key @returns {boolean} */
const hasLocalValue = key => getPref(key, null) !== null;

/**
 * The account form of a key's local value (null when it has none): what of it goes to the account.
 * @param {string} key
 */
function accountForm(key) {
    const value = getPref(key, null);
    return isObject(value) && TO_ACCOUNT[key] ? TO_ACCOUNT[key](value) : value;
}

/** @param {string} name @param {string} field */
const syncedId = (name, field) => `${name}.${field}`;

/** What the device last read from or saved to the account (SYNCED_KEY). @returns {Record<string, string>} */
function readSynced() {
    try {
        const synced = JSON.parse(safeStorage.getItem(SYNCED_KEY) ?? '{}');
        return isObject(synced) ? synced : {};
    } catch {
        return {};
    }
}

/** @param {Record<string, string>} synced */
const writeSynced = synced => safeStorage.setItem(SYNCED_KEY, JSON.stringify(synced));

/**
 * Records `value` (an account form; null: the account does not have the field) as the account's value of the field.
 * @param {Record<string, string>} synced @param {string} id @param {unknown} value
 */
function recordSynced(synced, id, value) {
    if (value === null || value === undefined) delete synced[id];
    else synced[id] = JSON.stringify(value);
}

/**
 * The account form of a section from the local values: every field (or only those in `only`), null for a
 * key without a value; null when no key has one (and `only` is not given: a partial section is never null).
 * @param {string} name @param {Set<string>|null} [only]
 */
function buildSection(name, only = null) {
    const fields = /** @type {Record<string, unknown>} */ ({});
    let any = !!only;
    for (const { key, field } of SECTIONS.get(name) ?? []) {
        if (only && !only.has(field)) continue;
        const value = accountForm(key);
        any ||= value !== null;
        fields[field] = value;
    }
    return any ? fields : null;
}

/**
 * The PATCH body of the pending sections: a section the server replaces whole with all its fields (the changed ones and
 * the current values of the others, so none is lost), a merged section with its changed fields only.
 * @param {PendingSections} pending
 */
const buildBody = pending => Object.fromEntries([...pending].map(([name, only]) =>
    [name, buildSection(name, MERGED_SECTIONS.has(name) ? only : null)]));

/** @param {unknown} e */
const isConflict = e => !!e && typeof e === 'object' && /** @type {any} */ (e).status === 409;

/** The Registry has no such route (an older one): there is nothing to sync with, which is not a failure to warn about. @param {unknown} e */
const isMissingRoute = e => !!e && typeof e === 'object' && [404, 405].includes(/** @type {any} */ (e).status);

/** The data the device keeps for the signed-in user alone (the splat views they set up, the clipboard of the dataset page). */
function forgetUserDeviceData() {
    removePref(PREF.SPLAT_VIEW_SETTINGS);
    useClipboardStore().clear();
}

/**
 * The synced local values stay with the account they were synced with: another account that signs in on this
 * device starts without them, and without the data the device kept for the previous user (which a session that
 * expired while no page was open left behind). A device with no owner on record cannot tell whose they are by
 * the record:
 *  - a session restored from storage was on the device before the page opened, so its values are that user's
 *    (a Hub that did not record the owner yet set them): they stay, and their account is seeded with them;
 *  - a sign-in made on the page follows a sign-out (values set while nobody was signed in, or by a user who
 *    signed out before the owner was recorded): the account alone gives the values of its first session.
 * Records `user` as their owner.
 * @param {string} user
 * @param {boolean} restored the session was restored from storage when the page opened, not signed in on it
 */
function adoptDevice(user, restored) {
    const owner = safeStorage.getItem(OWNER_KEY);
    const theirs = owner === user || (owner === null && restored);
    if (!theirs) {
        for (const key of Object.keys(ACCOUNT_SECTIONS)) removePref(key);
        safeStorage.removeItem(SYNCED_KEY);
        forgetUserDeviceData();
    }
    safeStorage.setItem(OWNER_KEY, user);
}

export const usePreferencesStore = defineStore('preferences', () => {
    const auth = useAuthStore();
    const notify = useNotify();

    /** @type {import('vue').Ref<'idle'|'loading'|'saving'|'error'>} */
    const status = ref('idle');
    /** The sections (and fields) to send. @type {PendingSections} */
    const dirty = new Map();
    /** The sections (and fields) of the request in flight. @type {PendingSections} */
    const inFlight = new Map();
    /** @type {ReturnType<typeof setTimeout>|null} */
    let timer = null;
    /** Bumped when the session ends or changes: the answers of an older one are dropped. */
    let session = 0;
    let loading = false;
    let sending = false;
    let warned = false;
    /** The Registry answered that it has no preferences route: the sync is off for the page's lifetime. */
    let unsupported = false;
    /** @type {Promise<void>|null} */
    let loadRunning = null;
    /** @type {(() => void)|null} */
    let unsubscribe = null;

    function clearTimer() {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    }

    /** @param {string} name @param {string} [field] the changed field; the whole section when not given */
    function markSection(name, field) {
        if (unsupported || !auth.isLoggedIn || !SECTIONS.has(name)) return;
        addPending(dirty, name, field);
        if (!loading) status.value = 'saving';
        clearTimer();
        timer = setTimeout(() => { timer = null; void send(); }, SAVE_DELAY_MS);
    }

    /** @type {import('@/libs/preferences').PrefListener} */
    function onLocalChange(key, _value, origin) {
        if (origin === 'local' && Object.hasOwn(ACCOUNT_SECTIONS, key)) markSection(ACCOUNT_SECTIONS[key][0], ACCOUNT_SECTIONS[key][1]);
    }

    /** The send failed or the load did: keep what is pending, say so once per session. @param {unknown} error */
    function fail(error) {
        status.value = 'error';
        console.warn('Preferences are not synced with the account', error);
        if (!warned) {
            warned = true;
            notify.warn('Your preferences could not be saved to your account. They are kept on this device and sent again with your next change.',
                { summary: 'Preferences' });
        }
    }

    /** The Registry has no preferences route: nothing is synced, nothing is pending, nothing is said. @returns {false} */
    function switchOff() {
        unsupported = true;
        clearTimer();
        dirty.clear();
        inFlight.clear();
        status.value = 'idle';
        return false;
    }

    /**
     * Reads the account and applies it to the fields that are not dirty or being sent (those
     * hold a newer local change: the fields that changed, or every field of a section reset or renamed), nor changed on
     * this device since the last read or save (the local value is not the one recorded then: a change of a page that
     * closed before it was sent), which are marked dirty: the account
     * wins for the other fields it has, also the other fields of a section that has a change waiting, which is then sent
     * whole with them; a field it lacks that it had at the last read or save is removed here (another device reset it),
     * one it never had that has a local value is marked dirty (sent), except for an ACCOUNT_OWNED key, whose local
     * value is removed (the account always wins for those). A
     * field the account holds under its old name (RENAMED_PREFS) counts as the new field, and its
     * section is marked dirty so the next save leaves the old name out.
     * Returns false when it failed or the session ended meanwhile.
     * @param {number} sessionId
     */
    async function fetchAndApply(sessionId) {
        loading = true;
        status.value = 'loading';
        let account;
        try {
            account = await reg.getRequest(ENDPOINT, { cache: false });
        } catch (e) {
            if (sessionId !== session) return false;
            loading = false;
            if (isMissingRoute(e)) return switchOff();
            fail(e);
            return false;
        }
        if (sessionId !== session) return false;
        loading = false;

        const sections = isObject(account) ? account : {};
        const synced = readSynced();
        for (const [name, fields] of SECTIONS) {
            const stored = Object.hasOwn(sections, name) ? sections[name] : null;
            /** @param {string | undefined} field */
            const holds = field => !!field && isObject(stored) && Object.hasOwn(stored, field);
            // Decided before the loop: what this loop marks dirty must not hide the other fields of the section
            const held = new Set(fields.map(f => f.field).filter(f => isPending(dirty, name, f) || isPending(inFlight, name, f)));
            for (const { key, field } of fields) {
                if (held.has(field)) continue;
                const oldField = RENAMED_PREFS[key]?.field;
                const id = syncedId(name, field);
                const owned = ACCOUNT_OWNED.includes(key);
                const wasSynced = !owned && Object.hasOwn(synced, id);
                if (wasSynced && synced[id] !== JSON.stringify(accountForm(key))) {
                    // Changed on this device since the account was last read or saved: newer than the account
                    addPending(dirty, name, field);
                    continue;
                }
                if (holds(field)) applyAccountValue(key, stored[field]);
                else if (holds(oldField)) applyAccountValue(key, stored[/** @type {string} */ (oldField)]);
                else if (owned || wasSynced) applyAccountValue(key, null);
                else if (hasLocalValue(key)) addPending(dirty, name, field);
                if (holds(oldField)) addPending(dirty, name);
                // What the local value now is, as the account has it (a field to be seeded is not in the account yet)
                if (!owned && !isPending(dirty, name, field)) recordSynced(synced, id, accountForm(key));
            }
        }
        writeSynced(synced);
        status.value = dirty.size ? 'saving' : 'idle';
        return true;
    }

    /**
     * Records the sections of a save the server took as the account's values of their fields (the merged section's
     * fields are the account's alone, ACCOUNT_OWNED, and are not recorded).
     * @param {Record<string, Record<string, unknown>|null>} body
     */
    function recordSaved(body) {
        const synced = readSynced();
        for (const [name, values] of Object.entries(body)) {
            if (MERGED_SECTIONS.has(name)) continue;
            for (const { field } of SECTIONS.get(name) ?? []) recordSynced(synced, syncedId(name, field), values?.[field] ?? null);
        }
        writeSynced(synced);
    }

    /**
     * Sends the dirty sections, one request at a time, until none is left or a change is waiting out its delay. Each
     * request follows a read of the account (fetchAndApply), so what another device saved since the last read wins
     * over this device's copy of the fields not changed here; `fresh`: the account was just read, the first request
     * goes without another read.
     * @param {boolean} [fresh]
     */
    async function send(fresh = false) {
        if (sending || loading || !auth.isLoggedIn) return;
        const sessionId = session;
        sending = true;
        let reloaded = false;
        try {
            while (dirty.size && timer === null && !loading) {
                if (!fresh && !await fetchAndApply(sessionId)) return;
                fresh = false;
                // A change made during the read waits out its delay; its send reads again
                if (!dirty.size || timer !== null) break;
                const batch = new Map(dirty);
                dirty.clear();
                batch.forEach((fields, name) => inFlight.set(name, fields));
                status.value = 'saving';
                const body = buildBody(batch);
                try {
                    await reg.patchRequest(ENDPOINT, body, { invalidate: ENDPOINT });
                } catch (e) {
                    if (sessionId !== session) return;
                    if (isMissingRoute(e)) {
                        switchOff();
                        return;
                    }
                    inFlight.clear();
                    for (const [name, fields] of batch) {
                        if (fields === null) addPending(dirty, name);
                        else fields.forEach(field => addPending(dirty, name, field));
                    }
                    // The account changed during the save: read it (at the top of the loop), then send what is still pending
                    if (isConflict(e) && !reloaded) {
                        reloaded = true;
                        continue;
                    }
                    fail(e);
                    return;
                }
                if (sessionId !== session) return;
                recordSaved(body);
                inFlight.clear();
                reloaded = false;
            }
            status.value = dirty.size ? 'saving' : 'idle';
        } finally {
            if (sessionId === session) sending = false;
        }
    }

    /** Sends what is pending now, without waiting out the delay. @param {boolean} [fresh] the account was just read (send) */
    function sendNow(fresh = false) {
        clearTimer();
        return send(fresh);
    }

    /** Reads the account's preferences and reconciles (see fetchAndApply), then sends what is pending. */
    function load() {
        if (unsupported || !auth.isLoggedIn) return Promise.resolve();
        loadRunning ??= (async () => {
            const sessionId = session;
            try {
                if (await fetchAndApply(sessionId)) await sendNow(true);
            } finally {
                if (sessionId === session) loadRunning = null;
            }
        })();
        return loadRunning;
    }

    function start() {
        unsubscribe ??= onPrefChange(onLocalChange);
        return load();
    }

    /** Logout or user switch: nothing is sent for the old session. Local values stay. */
    function stop() {
        session++;
        clearTimer();
        dirty.clear();
        inFlight.clear();
        unsubscribe?.();
        unsubscribe = null;
        loading = false;
        sending = false;
        warned = false;
        loadRunning = null;
        status.value = 'idle';
    }

    /**
     * Back to the defaults: removes the section's local values and sends the section as null.
     * Open views follow, as the removal is a preference change.
     * @param {string} name
     */
    function resetSection(name) {
        for (const { key } of SECTIONS.get(name) ?? []) removePref(key);
        markSection(name);
    }

    function resetAll() {
        for (const name of SECTIONS.keys()) resetSection(name);
    }

    // A new session starts for every login and every change of user; a session that ended takes the user's device-only data.
    // The first run sees the login state the page opened with (the store is made at boot): a session there was restored.
    watch(() => (auth.isLoggedIn ? `user:${auth.username}` : ''), (who, before) => {
        stop();
        if (who) {
            adoptDevice(auth.username, before === undefined);
            void start();
        } else if (before) {
            forgetUserDeviceData();
        }
    }, { immediate: true });

    return { status, sections: [...SECTIONS.keys()], load, resetSection, resetAll };
});
