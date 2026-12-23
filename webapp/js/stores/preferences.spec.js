import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const h = vi.hoisted(() => ({ reg: null, auth: null, notify: null }));
vi.mock('@/libs/api/sharedRegistry', () => {
    h.reg = { getRequest: vi.fn(), patchRequest: vi.fn() };
    return { default: h.reg };
});
vi.mock('@/stores/auth', async () => {
    const { reactive } = await import('vue');
    h.auth = reactive({ username: 'ann', isLoggedIn: true });
    return { useAuthStore: () => h.auth };
});
vi.mock('@/composables/useNotify', () => {
    h.notify = { warn: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() };
    return { useNotify: () => h.notify };
});

const { usePreferencesStore } = await import('./preferences');
const {
    PREF, setPref, getPref, applyAccountValue, _resetPrefListenersForTests
} = await import('@/libs/preferences');
const { saveDatasetTablePreferences, saveOrgPageSettings } = await import('@/libs/storageUtils');

const ENDPOINT = '/users/preferences';
const OPTS = { invalidate: ENDPOINT };
let store;

/** A promise settled from the test, to hold a request in flight. */
function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}
const conflict = () => Object.assign(new Error('conflict'), { status: 409 });
const failure = () => Object.assign(new Error('server error'), { status: 500 });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const bodies = () => h.reg.patchRequest.mock.calls.map(c => c[1]);

/** A synced account whose sections match nothing local: loading it sends nothing. */
const SYNCED_ACCOUNT = { units: { measurement: 'metric' }, map: { showFlightPath: true } };

/**
 * The account on the server, as the Registry keeps it: GET answers it, PATCH sets the sections it sends (null deletes
 * one; every section but notifications is replaced whole). `account` can be changed from the test (another device).
 * @param {Record<string, any>} initial
 */
function serveAccount(initial) {
    const server = { account: structuredClone(initial) };
    h.reg.getRequest.mockImplementation(async () => structuredClone(server.account));
    h.reg.patchRequest.mockImplementation(async (_url, body) => {
        for (const [name, value] of Object.entries(body)) {
            if (value === null) delete server.account[name];
            else server.account[name] = name === 'notifications' ? { ...server.account[name], ...value } : structuredClone(value);
        }
        return structuredClone(server.account);
    });
    return server;
}

/** Creates the store (the user is logged in) and lets the load settle. */
async function start(account = SYNCED_ACCOUNT) {
    h.reg.getRequest.mockResolvedValue(account);
    return open();
}

/** Creates the store with the answers set up before (serveAccount), as a page that opens, and lets the load settle. */
async function open() {
    setActivePinia(createPinia());
    store = usePreferencesStore();
    await tick();
    return store;
}

beforeEach(() => {
    vi.useFakeTimers();
    _resetPrefListenersForTests();
    localStorage.clear();
    sessionStorage.clear();
    // The device is Ann's (her session was the last one): what is set on it is hers
    localStorage.setItem('accountPrefsOwner', 'ann');
    h.auth.isLoggedIn = true;
    h.auth.username = 'ann';
    h.reg.getRequest.mockReset();
    h.reg.patchRequest.mockReset();
    h.reg.patchRequest.mockResolvedValue({});
    Object.values(h.notify).forEach(f => f.mockReset());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    store?.$dispose();
    store = null;
    _resetPrefListenersForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('preferences store: load', () => {
    it('reads the account without the request cache', async () => {
        await start();
        expect(h.reg.getRequest).toHaveBeenCalledTimes(1);
        expect(h.reg.getRequest).toHaveBeenCalledWith(ENDPOINT, { cache: false });
    });

    it('an empty account is seeded with one PATCH of the local values', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        setPref(PREF.SHOW_FLIGHT_PATH, false);
        await start({});
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        const [endpoint, body, options] = h.reg.patchRequest.mock.calls[0];
        expect(endpoint).toBe(ENDPOINT);
        expect(options).toEqual(OPTS);
        // A section is whole: unset fields are explicit nulls
        expect(body).toEqual({
            units: { measurement: 'imperial', currency: null },
            map: { basemap: null, customBasemap: null, showDirectionIndicators: null, showFlightPath: false, showDatasetNames: null, showPointCallouts: null }
        });
        expect(store.status).toBe('idle');
    });

    it('an empty account and nothing set locally sends no PATCH', async () => {
        await start({});
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
    });

    it('a null account body counts as empty', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await start(null);
        expect(bodies()).toEqual([{ units: { measurement: 'imperial', currency: null } }]);
    });

    it('a non-empty account overwrites the local values and sends no PATCH', async () => {
        setPref(PREF.MEASURE_UNIT, 'metric');
        setPref(PREF.SHOW_FLIGHT_PATH, true);
        await start({ units: { measurement: 'imperial' }, map: { showFlightPath: false } });
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(getPref(PREF.SHOW_FLIGHT_PATH, true)).toBe(false);
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('applies object values of the account as they are', async () => {
        await start({ orgs: { list: { itemsPerPage: 50, ownedOnly: false, sortColumn: 'creationDate', sortDirection: 'desc', view: 'map' } }, units: { measurement: 'imperial' } });
        expect(getPref(PREF.ORG_PAGE, null)).toEqual({ itemsPerPage: 50, ownedOnly: false, sortColumn: 'creationDate', sortDirection: 'desc', view: 'map' });
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('a null field of the account removes the local value', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await start({ units: { measurement: null }, map: { showFlightPath: true } });
        expect(localStorage.getItem(PREF.MEASURE_UNIT)).toBeNull();
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('a field the account lacks but is set locally is sent, the account fields are not', async () => {
        setPref(PREF.SHOW_DIRECTION_INDICATORS, true);
        await start({ units: { measurement: 'imperial' }, map: { showFlightPath: true } });
        expect(bodies()).toEqual([{
            map: { basemap: null, customBasemap: null, showDirectionIndicators: true, showFlightPath: true, showDatasetNames: null, showPointCallouts: null }
        }]);
    });

    it('a section the account lacks is sent when set locally', async () => {
        setPref(PREF.FILE_VIEW_MODE, 'table');
        await start({ units: { measurement: 'imperial' } });
        expect(bodies()).toEqual([{ explorer: { viewMode: 'table', tableExpandedGrid: null, sortDescending: null } }]);
    });

    it('the detail of the 3D models is synced as viewers.modelDetail', async () => {
        await start({ units: { measurement: 'imperial' } });
        h.reg.patchRequest.mockClear();
        setPref(PREF.MODEL_DETAIL, 'balanced');
        await tick(600);
        expect(bodies()).toEqual([{ viewers: expect.objectContaining({ modelDetail: 'balanced' }) }]);
    });

    it('the detail of the 3D models of the account replaces the device one', async () => {
        setPref(PREF.MODEL_DETAIL, 'saver');
        await start({ viewers: { modelDetail: 'balanced' } });
        expect(getPref(PREF.MODEL_DETAIL, 'high')).toBe('balanced');
    });

    describe('build notifications (the server e-mails by them)', () => {
        it('are synced as notifications.builds', async () => {
            await start();
            setPref(PREF.BUILD_NOTIFICATIONS, 'failed');
            await tick(600);
            expect(bodies()).toEqual([{ notifications: { builds: 'failed' } }]);
        });

        it('take the account value over the device one', async () => {
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            await start({ ...SYNCED_ACCOUNT, notifications: { builds: 'failed' } });
            expect(getPref(PREF.BUILD_NOTIFICATIONS, '')).toBe('failed');
            expect(h.reg.patchRequest).not.toHaveBeenCalled();
        });

        it('a value left on the device is dropped, never sent, for an account without one', async () => {
            // Another user of this device, or a reset made on another device
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            await start(SYNCED_ACCOUNT);
            await tick(5000);
            expect(localStorage.getItem(PREF.BUILD_NOTIFICATIONS)).toBeNull();
            expect(h.reg.patchRequest).not.toHaveBeenCalled();
        });

        it('task notifications are synced as notifications.tasks alone, the builds field is not sent', async () => {
            await start({ ...SYNCED_ACCOUNT, notifications: { builds: 'failed' } });
            setPref(PREF.TASK_NOTIFICATIONS, 'all');
            await tick(600);
            expect(bodies()).toEqual([{ notifications: { tasks: 'all' } }]);
        });

        it('a task value left on the device is dropped, never sent, for an account without one', async () => {
            setPref(PREF.TASK_NOTIFICATIONS, 'all');
            await start(SYNCED_ACCOUNT);
            await tick(5000);
            expect(localStorage.getItem(PREF.TASK_NOTIFICATIONS)).toBeNull();
            expect(h.reg.patchRequest).not.toHaveBeenCalled();
        });

        it('a change made during the load is still sent', async () => {
            const read = deferred();
            h.reg.getRequest.mockReturnValue(read.promise);
            setActivePinia(createPinia());
            store = usePreferencesStore();
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            read.resolve(SYNCED_ACCOUNT);
            await tick(600);
            expect(getPref(PREF.BUILD_NOTIFICATIONS, '')).toBe('all');
            expect(bodies()).toEqual([{ notifications: { builds: 'all' } }]);
        });

        it('a build change during the load leaves the task choice of the account intact and out of the PATCH', async () => {
            const read = deferred();
            h.reg.getRequest.mockReturnValue(read.promise);
            setActivePinia(createPinia());
            store = usePreferencesStore();
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            read.resolve({ ...SYNCED_ACCOUNT, notifications: { builds: 'none', tasks: 'all' } });
            await tick(600);
            expect(bodies()).toEqual([{ notifications: { builds: 'all' } }]);
            expect(bodies()[0].notifications).not.toHaveProperty('tasks');
            // The field that was not changed follows the account
            expect(getPref(PREF.TASK_NOTIFICATIONS, '')).toBe('all');
            expect(getPref(PREF.BUILD_NOTIFICATIONS, '')).toBe('all');
        });

        it('changing both fields sends both, and a reset of the section still sends it as null', async () => {
            await start({ ...SYNCED_ACCOUNT, notifications: { builds: 'none', tasks: 'none' } });
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            setPref(PREF.TASK_NOTIFICATIONS, 'failed');
            await tick(600);
            expect(bodies()).toEqual([{ notifications: { builds: 'all', tasks: 'failed' } }]);
            store.resetSection('notifications');
            await tick(600);
            expect(bodies()[1]).toEqual({ notifications: null });
        });

        it('a failed send keeps only the changed field pending', async () => {
            await start({ ...SYNCED_ACCOUNT, notifications: { builds: 'none', tasks: 'all' } });
            h.reg.patchRequest.mockRejectedValueOnce(failure());
            setPref(PREF.BUILD_NOTIFICATIONS, 'failed');
            await tick(600);
            expect(bodies()).toEqual([{ notifications: { builds: 'failed' } }]);
            setPref(PREF.BUILD_NOTIFICATIONS, 'all');
            await tick(600);
            expect(bodies()[1]).toEqual({ notifications: { builds: 'all' } });
        });
    });

    it('does not echo what it applied (account origin is not sent)', async () => {
        await start({ units: { measurement: 'imperial' } });
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('a failed load sets the error status, warns once and keeps local values', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        h.reg.getRequest.mockRejectedValue(failure());
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        expect(store.status).toBe('error');
        expect(h.notify.warn).toHaveBeenCalledTimes(1);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('does nothing while logged out and starts on login', async () => {
        h.auth.isLoggedIn = false;
        await start();
        expect(h.reg.getRequest).not.toHaveBeenCalled();
        await store.load();
        expect(h.reg.getRequest).not.toHaveBeenCalled();
        h.auth.isLoggedIn = true;
        await tick();
        expect(h.reg.getRequest).toHaveBeenCalledTimes(1);
    });

    it('exposes the section names', async () => {
        await start();
        expect(store.sections).toEqual(['units', 'map', 'explorer', 'datasets', 'orgs', 'admin', 'viewers', 'notifications', 'stockpiles']);
    });
});

describe('preferences store: sending changes', () => {
    it('two changes within 600 ms are one PATCH with both sections', async () => {
        await start();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(300);
        setPref(PREF.FILE_VIEW_MODE, 'table');
        // the second change restarted the delay: 600 ms after the first is too early
        await tick(300);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        await tick(299);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        await tick(1);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        expect(bodies()[0]).toEqual({
            units: { measurement: 'imperial', currency: null },
            explorer: { viewMode: 'table', tableExpandedGrid: null, sortDescending: null }
        });
        expect(h.reg.patchRequest.mock.calls[0][2]).toEqual(OPTS);
    });

    it('sends a single change after 600 ms, not before', async () => {
        await start();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        expect(store.status).toBe('saving');
        await tick(599);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        await tick(1);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        expect(store.status).toBe('idle');
    });

    it('a change during an in-flight PATCH goes after it, never in parallel', async () => {
        await start();
        let running = 0;
        let maxRunning = 0;
        const first = deferred();
        h.reg.patchRequest.mockImplementationOnce(() => { running++; maxRunning = Math.max(maxRunning, running); return first.promise.finally(() => running--); });
        h.reg.patchRequest.mockImplementation(() => { running++; maxRunning = Math.max(maxRunning, running); return Promise.resolve({}).finally(() => running--); });

        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);

        setPref(PREF.FILE_VIEW_MODE, 'table');
        await tick(1000);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        expect(store.status).toBe('saving');

        first.resolve({});
        await tick();
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(2);
        expect(Object.keys(bodies()[1])).toEqual(['explorer']);
        expect(maxRunning).toBe(1);
        expect(store.status).toBe('idle');
    });

    it('a change of the section in flight is sent again after it', async () => {
        await start();
        const first = deferred();
        h.reg.patchRequest.mockImplementationOnce(() => first.promise);
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        setPref(PREF.MEASURE_UNIT, 'metric');
        await tick(600);
        first.resolve({});
        await tick();
        expect(bodies()).toEqual([{ units: { measurement: 'imperial', currency: null } }, { units: { measurement: 'metric', currency: null } }]);
    });

    it('409 reads the account, applies the clean sections and sends the dirty ones', async () => {
        await start();
        h.reg.patchRequest.mockRejectedValueOnce(conflict());
        h.reg.getRequest.mockResolvedValue({ units: { measurement: 'metric' }, map: { showFlightPath: true }, explorer: { viewMode: 'table', tableExpandedGrid: true, sortDescending: true } });
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        // The read at sign-in, the read before the save, the read after the 409
        expect(h.reg.getRequest).toHaveBeenCalledTimes(3);
        expect(h.reg.getRequest).toHaveBeenLastCalledWith(ENDPOINT, { cache: false });
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(2);
        // the dirty section is not overwritten by the account, and is sent again
        expect(bodies()[1]).toEqual({ units: { measurement: 'imperial', currency: null } });
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        // a section that was not dirty took the account's values
        expect(getPref(PREF.FILE_VIEW_MODE, '')).toBe('table');
        expect(store.status).toBe('idle');
        expect(h.notify.warn).not.toHaveBeenCalled();
    });

    it('after a 409 sends the changed field with the values another device saved in the other fields of its section', async () => {
        await start({ units: { measurement: 'metric', currency: 'EUR' }, map: { showFlightPath: true } });
        h.reg.patchRequest.mockRejectedValueOnce(conflict());
        // The read before the save, then another device changed the currency meanwhile
        h.reg.getRequest
            .mockResolvedValueOnce({ units: { measurement: 'metric', currency: 'EUR' }, map: { showFlightPath: true } })
            .mockResolvedValue({ units: { measurement: 'metric', currency: 'GBP' }, map: { showFlightPath: true } });
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(bodies()).toEqual([
            { units: { measurement: 'imperial', currency: 'EUR' } },
            { units: { measurement: 'imperial', currency: 'GBP' } }
        ]);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(getPref(PREF.CURRENCY, '')).toBe('GBP');
    });

    it('sends every section the server replaces whole with all its fields, whatever field changed', async () => {
        await start({ units: { measurement: 'metric', currency: 'EUR' }, map: { basemap: 'osm', showFlightPath: true } });
        setPref(PREF.CURRENCY, 'USD');
        setPref(PREF.SHOW_FLIGHT_PATH, false);
        await tick(600);
        const [body] = bodies();
        expect(body.units).toEqual({ measurement: 'metric', currency: 'USD' });
        // Every field of the map section, the ones without a value as null
        expect(Object.keys(body.map).sort()).toEqual(['basemap', 'customBasemap', 'showDatasetNames', 'showDirectionIndicators', 'showFlightPath', 'showPointCallouts']);
        expect(body.map).toMatchObject({ basemap: 'osm', showFlightPath: false });
    });

    it('a second consecutive 409 is an error, with one warning and no more requests', async () => {
        await start();
        h.reg.patchRequest.mockRejectedValue(conflict());
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        await tick(5000);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(2);
        expect(h.reg.getRequest).toHaveBeenCalledTimes(3);
        expect(store.status).toBe('error');
        expect(h.notify.warn).toHaveBeenCalledTimes(1);
    });

    it('a 409 after a successful send of the same loop may reload again', async () => {
        await start();
        h.reg.patchRequest
            .mockRejectedValueOnce(conflict())
            .mockResolvedValueOnce({})
            .mockRejectedValueOnce(conflict())
            .mockResolvedValue({});
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        setPref(PREF.FILE_VIEW_MODE, 'table');
        await tick(600);
        expect(store.status).toBe('idle');
        expect(h.notify.warn).not.toHaveBeenCalled();
    });

    it('does not send changes that come from the account or from another tab', async () => {
        await start();
        applyAccountValue(PREF.MEASURE_UNIT, 'imperial');
        localStorage.setItem(PREF.FILE_VIEW_MODE, 'table');
        window.dispatchEvent(new StorageEvent('storage', { key: PREF.FILE_VIEW_MODE, storageArea: localStorage }));
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('does not send the keys that stay on the device', async () => {
        await start();
        setPref(PREF.PANEL_SIZES, { 'x.desktop': 40 });
        setPref(PREF.ORG_PAGE_POSITION, { currentPage: 3, scrollTop: 10 });
        setPref(PREF.CLIPBOARD, 'x', { session: true });
        setPref('unrelated-key', 1);
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
    });

    it('never sends wmsLayers of the custom basemap', async () => {
        await start();
        setPref(PREF.CUSTOM_BASEMAP, {
            sourceType: 'wms', url: 'https://tiles.example/wms', layerName: 'l', attribution: 'x',
            wmsLayers: [{ name: 'a', title: 'A' }]
        });
        await tick(600);
        const custom = bodies()[0].map.customBasemap;
        expect(custom).toEqual({ sourceType: 'wms', url: 'https://tiles.example/wms', layerName: 'l', attribution: 'x' });
        expect(JSON.stringify(bodies())).not.toContain('wmsLayers');
    });

    it('sends the organisations list settings, the sort and the view included, and nothing else', async () => {
        await start();
        setPref(PREF.ORG_PAGE, { itemsPerPage: 25, ownedOnly: false, sortColumn: 'lastModified', sortDirection: 'desc', view: 'map', currentPage: 4, scrollTop: 99 });
        await tick(600);
        expect(bodies()[0]).toEqual({
            orgs: { list: { itemsPerPage: 25, ownedOnly: false, sortColumn: 'lastModified', sortDirection: 'desc', view: 'map' } }
        });
    });

    it('sends the dataset table settings whole, the view included', async () => {
        await start();
        setPref(PREF.DATASET_TABLE, { sortColumn: 'size', sortDirection: 'desc', itemsPerPage: 25, view: 'map' });
        await tick(600);
        expect(bodies()[0].datasets.table).toEqual({ sortColumn: 'size', sortDirection: 'desc', itemsPerPage: 25, view: 'map' });
    });

    it('sends a page size the user chose with its mark, in both list sections', async () => {
        await start();
        saveDatasetTablePreferences({ itemsPerPage: 10 });
        saveOrgPageSettings({ itemsPerPage: 25 });
        await tick(600);
        expect(bodies()[0].datasets.table).toMatchObject({ itemsPerPage: 10, pageSizeChosen: true });
        expect(bodies()[0].orgs.list).toMatchObject({ itemsPerPage: 25, pageSizeChosen: true });
    });

    it('applies the dataset table view of the account', async () => {
        await start({ datasets: { table: { sortColumn: 'name', sortDirection: 'asc', itemsPerPage: 10, view: 'map' } } });
        expect(getPref(PREF.DATASET_TABLE, null)).toEqual({ sortColumn: 'name', sortDirection: 'asc', itemsPerPage: 10, view: 'map' });
    });

    it('a failed PATCH keeps the section dirty, and the next change sends it with its own, warning once', async () => {
        await start();
        h.reg.patchRequest.mockRejectedValueOnce(failure());
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(store.status).toBe('error');
        expect(h.notify.warn).toHaveBeenCalledTimes(1);
        // no timed retry
        await tick(60000);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);

        h.reg.patchRequest.mockRejectedValueOnce(failure());
        setPref(PREF.FILE_VIEW_MODE, 'table');
        await tick(600);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(2);
        expect(Object.keys(bodies()[1]).sort()).toEqual(['explorer', 'units']);
        expect(h.notify.warn).toHaveBeenCalledTimes(1);

        setPref(PREF.FILE_VIEW_MODE, 'grid');
        await tick(600);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(3);
        expect(Object.keys(bodies()[2]).sort()).toEqual(['explorer', 'units']);
        expect(store.status).toBe('idle');
    });

    it('a failed PATCH is sent again by the next load', async () => {
        await start();
        h.reg.patchRequest.mockRejectedValueOnce(failure());
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        h.reg.getRequest.mockResolvedValue({ units: { measurement: 'metric' }, map: { showFlightPath: true } });
        await store.load();
        // the section is dirty: the account does not overwrite it, and it goes out
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(bodies()[1]).toEqual({ units: { measurement: 'imperial', currency: null } });
    });
});

describe('preferences store: local change during load', () => {
    it('keeps the section and the value, and sends it after the load', async () => {
        const account = deferred();
        h.reg.getRequest.mockReturnValue(account.promise);
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        expect(store.status).toBe('loading');

        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(1000); // longer than the delay: nothing is sent while loading
        expect(h.reg.patchRequest).not.toHaveBeenCalled();

        account.resolve({ units: { measurement: 'metric' }, map: { showFlightPath: false } });
        await tick();
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        // the other section took the account
        expect(getPref(PREF.SHOW_FLIGHT_PATH, true)).toBe(false);
        expect(bodies()).toEqual([{ units: { measurement: 'imperial', currency: null } }]);
    });

    it('sends the section whole with the account values of its other fields: a change of the units keeps the currency', async () => {
        const account = deferred();
        h.reg.getRequest.mockReturnValue(account.promise);
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();

        // A device that has no currency yet; the account has one, set on another device
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(1000);
        account.resolve({ units: { measurement: 'metric', currency: 'USD' }, map: { showFlightPath: true } });
        await tick();

        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(getPref(PREF.CURRENCY, '')).toBe('USD');
        expect(bodies()).toEqual([{ units: { measurement: 'imperial', currency: 'USD' } }]);
    });
});

describe('preferences store: session end', () => {
    it('logout cancels the pending delay and sends nothing afterwards', async () => {
        await start();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(300);
        h.auth.isLoggedIn = false;
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        setPref(PREF.MEASURE_UNIT, 'metric');
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        // local values stay
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
        expect(store.status).toBe('idle');
    });

    it('the result of a PATCH that was in flight at logout is ignored (failure: no warning)', async () => {
        await start();
        const inFlight = deferred();
        h.reg.patchRequest.mockReturnValueOnce(inFlight.promise);
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        h.auth.isLoggedIn = false;
        await tick();
        inFlight.reject(failure());
        await tick();
        expect(h.notify.warn).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
    });

    it('a 409 that arrives after logout does not read the account', async () => {
        await start();
        const inFlight = deferred();
        h.reg.patchRequest.mockReturnValueOnce(inFlight.promise);
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        h.auth.isLoggedIn = false;
        await tick();
        inFlight.reject(conflict());
        await tick();
        // The read at sign-in and the one before the save, none after the 409
        expect(h.reg.getRequest).toHaveBeenCalledTimes(2);
    });

    it('the account read that arrives after logout is not applied', async () => {
        const account = deferred();
        h.reg.getRequest.mockReturnValue(account.promise);
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        h.auth.isLoggedIn = false;
        await tick();
        account.resolve({ units: { measurement: 'imperial' } });
        await tick();
        expect(localStorage.getItem(PREF.MEASURE_UNIT)).toBeNull();
        expect(store.status).toBe('idle');
    });

    it('a new login starts a new session: loads again, and the old answer is dropped', async () => {
        const oldAnswer = deferred();
        h.reg.getRequest.mockReturnValueOnce(oldAnswer.promise);
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        h.reg.getRequest.mockResolvedValue({ units: { measurement: 'metric' }, map: { showFlightPath: true } });
        h.auth.username = 'bob';
        await tick();
        expect(h.reg.getRequest).toHaveBeenCalledTimes(2);
        oldAnswer.resolve({ units: { measurement: 'imperial' } });
        await tick();
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
    });

    it('logs in again after a logout, and warns again in the new session', async () => {
        await start();
        h.reg.patchRequest.mockRejectedValue(failure());
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(h.notify.warn).toHaveBeenCalledTimes(1);
        h.auth.isLoggedIn = false;
        await tick();
        h.auth.isLoggedIn = true;
        await tick();
        // the account is read again; the dirty set of the old session is gone, nothing local is unsent
        expect(h.reg.getRequest).toHaveBeenCalledTimes(3);
    });
});

// Device A is this page; device B of the same account is what changes the account on the server meanwhile
describe('preferences store: two devices of one account', () => {
    const A_VALUES = { units: { measurement: 'imperial', currency: 'EUR' }, map: { basemap: 'osm' } };

    /** Device A's page closes: nothing more is sent from it, its local values stay. */
    function closePage() {
        store.$dispose();
        store = null;
        vi.clearAllTimers();
        _resetPrefListenersForTests();
    }

    it('a device that opens again after another one reset all takes the defaults and sends none of its old values', async () => {
        const server = serveAccount(A_VALUES);
        await open();
        expect(getPref(PREF.CURRENCY, '')).toBe('EUR');
        closePage();

        // Device B: Preferences > Reset all
        server.account = {};
        await open();
        await tick(5000);

        expect(getPref(PREF.MEASURE_UNIT, null)).toBeNull();
        expect(getPref(PREF.CURRENCY, null)).toBeNull();
        expect(getPref(PREF.BASEMAP, null)).toBeNull();
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(server.account).toEqual({});
    });

    it('the next save of a device that stayed open after another one reset all sends its own change, not its old values', async () => {
        const server = serveAccount(A_VALUES);
        await open();
        server.account = {};

        setPref(PREF.SHOW_FLIGHT_PATH, false);
        await tick(600);

        expect(bodies()).toEqual([{ map: { basemap: null, customBasemap: null, showDirectionIndicators: null, showFlightPath: false, showDatasetNames: null, showPointCallouts: null } }]);
        expect(server.account).toEqual({ map: { basemap: null, customBasemap: null, showDirectionIndicators: null, showFlightPath: false, showDatasetNames: null, showPointCallouts: null } });
        expect(getPref(PREF.BASEMAP, null)).toBeNull();
        expect(getPref(PREF.MEASURE_UNIT, null)).toBeNull();
    });

    it('a save sends the value another device saved since the last read in the fields not changed here', async () => {
        const server = serveAccount(A_VALUES);
        await open();
        server.account = { ...A_VALUES, units: { measurement: 'imperial', currency: 'GBP' } };

        setPref(PREF.MEASURE_UNIT, 'metric');
        await tick(600);

        expect(bodies()).toEqual([{ units: { measurement: 'metric', currency: 'GBP' } }]);
        expect(getPref(PREF.CURRENCY, '')).toBe('GBP');
    });

    it('a change made on this device after its last read, not sent before the page closed, wins at the next open', async () => {
        const server = serveAccount(A_VALUES);
        await open();
        setPref(PREF.CURRENCY, 'GBP');
        closePage();
        expect(h.reg.patchRequest).not.toHaveBeenCalled();

        // Device B changes another field of the section meanwhile
        server.account = { ...A_VALUES, units: { measurement: 'metric', currency: 'EUR' } };
        await open();
        await tick(600);

        expect(getPref(PREF.CURRENCY, '')).toBe('GBP');
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
        expect(server.account.units).toEqual({ measurement: 'metric', currency: 'GBP' });
    });

    it('a device whose values were never in the account still seeds an empty account with them', async () => {
        setPref(PREF.CURRENCY, 'EUR');
        const server = serveAccount({});
        await open();
        expect(server.account).toEqual({ units: { measurement: null, currency: 'EUR' } });

        // Then reset on device B: the device that seeded it takes the reset too
        closePage();
        server.account = {};
        await open();
        expect(getPref(PREF.CURRENCY, null)).toBeNull();
        expect(server.account).toEqual({});
    });
});

describe('preferences store: another user on the same device', () => {
    const CUSTOM = { url: 'https://tiles.example/{z}/{x}/{y}?access_token=ann-secret' };

    it('does not carry the previous user\'s synced settings into the next user\'s account', async () => {
        await start({});
        setPref(PREF.CUSTOM_BASEMAP, CUSTOM);
        setPref(PREF.STOCKPILE_MATERIALS, { overrides: {}, custom: [{ name: 'Ann gravel', price: 31 }] });
        await tick(600);
        expect(bodies().at(-1)).toMatchObject({ map: { customBasemap: CUSTOM } });
        h.reg.patchRequest.mockClear();

        // Ann signs out, Ben signs in on the same browser: his account is empty
        h.auth.isLoggedIn = false;
        await tick();
        h.reg.getRequest.mockResolvedValue({});
        h.auth.username = 'ben';
        h.auth.isLoggedIn = true;
        await tick(600);

        expect(getPref(PREF.CUSTOM_BASEMAP, null)).toBeNull();
        expect(getPref(PREF.STOCKPILE_MATERIALS, null)).toBeNull();
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('keeps the settings for the same user signing in again, and sends nothing for them', async () => {
        const server = serveAccount({});
        await open();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        const saves = h.reg.patchRequest.mock.calls.length;
        h.auth.isLoggedIn = false;
        await tick();
        h.auth.isLoggedIn = true;
        await tick(600);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(server.account.units).toEqual({ measurement: 'imperial', currency: null });
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(saves);
    });

    // Values from before the device recorded an owner, or set while nobody was signed in, may be another user's
    it('gives the first user of a device that has no owner on record the values of their account alone, and sends none', async () => {
        localStorage.removeItem('accountPrefsOwner');
        h.auth.isLoggedIn = false;
        setPref(PREF.MEASURE_UNIT, 'imperial');
        setPref(PREF.CUSTOM_BASEMAP, CUSTOM);
        serveAccount({ units: { measurement: 'metric' } });
        await open();
        h.auth.username = 'ben';
        h.auth.isLoggedIn = true;
        await tick(600);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
        expect(getPref(PREF.CUSTOM_BASEMAP, null)).toBeNull();
        expect(h.reg.patchRequest).not.toHaveBeenCalled();

        // From then on the device is Ben's: what he sets is sent, and kept when he signs in again
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(bodies().at(-1)).toMatchObject({ units: { measurement: 'imperial' } });
        h.auth.isLoggedIn = false;
        await tick();
        h.auth.isLoggedIn = true;
        await tick(600);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
    });

    /** Splat views and a clipboard item of the device, then the store as the page opens (a session restored when logged in). */
    async function openWithDeviceData(account) {
        const { useClipboardStore } = await import('@/stores/clipboard');
        setPref(PREF.SPLAT_VIEW_SETTINGS, [['ddb://h/o/d/a.spz', { upAxis: '+z' }]]);
        setActivePinia(createPinia());
        const clipboard = useClipboardStore();
        clipboard.copy({ orgSlug: 'acme', dsSlug: 'site', basePath: '' }, [{ entry: { path: 'a.jpg', type: 1, size: 1 } }]);
        h.reg.getRequest.mockResolvedValue(account);
        store = usePreferencesStore();
        await tick(600);
        return clipboard;
    }

    // A Hub that did not record the owner yet set these values in the session the page now restores: they are Ann's
    it('keeps the values, the splat views and the clipboard of a restored session on a device with no owner on record, and seeds the account with them', async () => {
        localStorage.removeItem('accountPrefsOwner');
        setPref(PREF.MEASURE_UNIT, 'imperial');
        setPref(PREF.CUSTOM_BASEMAP, CUSTOM);
        const clipboard = await openWithDeviceData({});

        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(getPref(PREF.CUSTOM_BASEMAP, null)).toEqual(CUSTOM);
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).not.toBeNull();
        expect(clipboard.isEmpty).toBe(false);
        expect(bodies()).toEqual([expect.objectContaining({
            units: { measurement: 'imperial', currency: null },
            map: expect.objectContaining({ customBasemap: CUSTOM })
        })]);
        expect(localStorage.getItem('accountPrefsOwner')).toBe('ann');
    });

    it('a restored session on a device with no owner on record lets the account win for the fields it has', async () => {
        localStorage.removeItem('accountPrefsOwner');
        setPref(PREF.MEASURE_UNIT, 'imperial');
        setPref(PREF.SHOW_FLIGHT_PATH, false);
        await openWithDeviceData({ units: { measurement: 'metric' } });
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
        expect(getPref(PREF.SHOW_FLIGHT_PATH, true)).toBe(false);
        expect(bodies()).toEqual([{ map: expect.objectContaining({ showFlightPath: false }) }]);
    });

    it('keeps the values, the splat views and the clipboard of a restored session on the device of the same user', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        const clipboard = await openWithDeviceData(SYNCED_ACCOUNT);
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('metric');
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).not.toBeNull();
        expect(clipboard.isEmpty).toBe(false);
        expect(localStorage.getItem('accountPrefsOwner')).toBe('ann');
    });

    it('a restored session of another user than the owner on record starts without the owner\'s values and device data', async () => {
        localStorage.setItem('accountPrefsOwner', 'ben');
        setPref(PREF.MEASURE_UNIT, 'imperial');
        const clipboard = await openWithDeviceData({});
        expect(getPref(PREF.MEASURE_UNIT, null)).toBeNull();
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).toBeNull();
        expect(clipboard.isEmpty).toBe(true);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(localStorage.getItem('accountPrefsOwner')).toBe('ann');
    });

    // The previous user signed out before the owner was recorded: whose the values are is unknown
    it('a sign-in on the page of a device with no owner on record removes the values, the splat views and the clipboard', async () => {
        localStorage.removeItem('accountPrefsOwner');
        h.auth.isLoggedIn = false;
        setPref(PREF.MEASURE_UNIT, 'imperial');
        const clipboard = await openWithDeviceData({});
        // Nobody is signed in yet: nothing is removed
        expect(getPref(PREF.MEASURE_UNIT, '')).toBe('imperial');
        expect(clipboard.isEmpty).toBe(false);

        h.auth.isLoggedIn = true;
        await tick(600);
        expect(getPref(PREF.MEASURE_UNIT, null)).toBeNull();
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).toBeNull();
        expect(clipboard.isEmpty).toBe(true);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(localStorage.getItem('accountPrefsOwner')).toBe('ann');
    });

    // The previous session ended while no page was open (it expired): no page saw it end
    it('removes the splat views and the clipboard of the previous user when another user signs in', async () => {
        const { useClipboardStore } = await import('@/stores/clipboard');
        h.auth.isLoggedIn = false;
        setPref(PREF.SPLAT_VIEW_SETTINGS, [['ddb://h/o/d/a.spz', { upAxis: '+z' }]]);
        setActivePinia(createPinia());
        const clipboard = useClipboardStore();
        clipboard.copy({ orgSlug: 'acme', dsSlug: 'site', basePath: '' }, [{ entry: { path: 'a.jpg', type: 1, size: 1 } }]);
        h.reg.getRequest.mockResolvedValue({});
        store = usePreferencesStore();
        await tick();
        // Nobody is signed in yet: a visitor's splat views stay
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).not.toBeNull();

        h.auth.username = 'ben';
        h.auth.isLoggedIn = true;
        await tick(600);
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).toBeNull();
        expect(clipboard.isEmpty).toBe(true);
    });

    it('tells the open views that the previous user\'s values are gone', async () => {
        await start({});
        setPref(PREF.BASEMAP, 'streets');
        h.auth.isLoggedIn = false;
        await tick();
        const seen = [];
        const off = (await import('@/libs/preferences')).onPrefChange((key, value) => seen.push([key, value]));
        h.reg.getRequest.mockResolvedValue({});
        h.auth.username = 'ben';
        h.auth.isLoggedIn = true;
        await tick(600);
        off();
        expect(seen).toContainEqual([PREF.BASEMAP, null]);
    });

    it('removes the splat views the user set up when the session ends, and not before', async () => {
        await start({});
        setPref(PREF.SPLAT_VIEW_SETTINGS, [['ddb://h/o/d/a.spz', { upAxis: '+z' }]]);
        await tick(600);
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).not.toBeNull();
        h.auth.isLoggedIn = false;
        await tick();
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).toBeNull();
    });

    it('empties the clipboard of the dataset page when the session ends, so the next user does not paste it', async () => {
        const { useClipboardStore } = await import('@/stores/clipboard');
        await start({});
        const clipboard = useClipboardStore();
        clipboard.copy({ orgSlug: 'acme', dsSlug: 'site', basePath: '' }, [{ entry: { path: 'a.jpg', type: 1, size: 1 } }]);
        await tick();
        expect(sessionStorage.getItem(PREF.CLIPBOARD)).not.toBeNull();
        h.auth.isLoggedIn = false;
        await tick();
        expect(clipboard.isEmpty).toBe(true);
        expect(sessionStorage.getItem(PREF.CLIPBOARD)).toBeNull();
    });

    it('does not remove the splat views of a visitor who was never signed in', async () => {
        h.auth.isLoggedIn = false;
        setPref(PREF.SPLAT_VIEW_SETTINGS, [['ddb://h/o/d/a.spz', { upAxis: '+z' }]]);
        await start({});
        expect(getPref(PREF.SPLAT_VIEW_SETTINGS, null)).not.toBeNull();
    });
});

describe('preferences store: a Registry without the preferences route', () => {
    const missing = () => Object.assign(new Error('Not Found'), { status: 404 });

    it('is quiet: no warning, no error status, nothing sent', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        h.reg.getRequest.mockRejectedValue(missing());
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        expect(h.notify.warn).not.toHaveBeenCalled();
        expect(console.warn).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });

    it('does not ask again on a change, a reload of the store or a new session of the page', async () => {
        h.reg.getRequest.mockRejectedValue(missing());
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        await store.load();
        expect(h.reg.getRequest).toHaveBeenCalledTimes(1);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
        expect(h.notify.warn).not.toHaveBeenCalled();
    });

    it('a route that goes missing on save is quiet too', async () => {
        await start({});
        h.reg.patchRequest.mockRejectedValue(missing());
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await tick(600);
        expect(h.notify.warn).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
    });

    it('any other failure still warns', async () => {
        h.reg.getRequest.mockRejectedValue(failure());
        setActivePinia(createPinia());
        store = usePreferencesStore();
        await tick();
        expect(h.notify.warn).toHaveBeenCalledTimes(1);
    });
});

describe('preferences store: reset', () => {
    it('resetSection removes the local values and sends the section as null', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await start({ units: { measurement: 'imperial' }, map: { showFlightPath: true } });
        const events = [];
        const { onPrefChange } = await import('@/libs/preferences');
        const off = onPrefChange((k, v, o) => events.push([k, o]));
        store.resetSection('units');
        expect(localStorage.getItem(PREF.MEASURE_UNIT)).toBeNull();
        expect(events).toContainEqual([PREF.MEASURE_UNIT, 'local']); // open views follow
        off();
        await tick(600);
        expect(bodies()).toEqual([{ units: null }]);
    });

    it('resetSection goes through the queue, never a separate request in parallel', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await start({ units: { measurement: 'imperial' } });
        const first = deferred();
        h.reg.patchRequest.mockReturnValueOnce(first.promise);
        setPref(PREF.FILE_VIEW_MODE, 'table');
        await tick(600);
        store.resetSection('units');
        await tick(1000);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        first.resolve({});
        await tick();
        expect(bodies()[1]).toEqual({ units: null });
    });

    it('resetAll removes every account value and sends every section as null in one PATCH', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        setPref(PREF.FILE_VIEW_MODE, 'table');
        setPref(PREF.MODEL_LIGHTING, { ambientIntensity: 1 });
        setPref(PREF.PANEL_SIZES, { a: 1 });
        await start({ units: { measurement: 'imperial' }, explorer: { viewMode: 'table' }, viewers: { modelLighting: { ambientIntensity: 1 } } });
        store.resetAll();
        expect(localStorage.getItem(PREF.MEASURE_UNIT)).toBeNull();
        expect(localStorage.getItem(PREF.FILE_VIEW_MODE)).toBeNull();
        expect(localStorage.getItem(PREF.MODEL_LIGHTING)).toBeNull();
        // a device-only key is not an account value
        expect(localStorage.getItem(PREF.PANEL_SIZES)).not.toBeNull();
        await tick(600);
        expect(h.reg.patchRequest).toHaveBeenCalledTimes(1);
        expect(bodies()[0]).toEqual({ units: null, map: null, explorer: null, datasets: null, orgs: null, admin: null, viewers: null, notifications: null, stockpiles: null });
    });

    describe('the lighting of the 3D models, stored as the Nexus lighting before', () => {
        const OLD_KEY = 'nexus-lighting-settings';

        it('carries the account\'s old field over to the new one and sends the section without the old name', async () => {
            await start({ viewers: { nexusLighting: { ambientIntensity: 2 }, splatNavMode: 'fly' } });
            expect(getPref(PREF.MODEL_LIGHTING, null)).toEqual({ ambientIntensity: 2 });
            await tick(600);
            expect(bodies()).toEqual([{ viewers: { leftDrag: null, splatNavMode: 'fly', modelLighting: { ambientIntensity: 2 }, splatQuality: null, modelDetail: null, drawingBackground: null, unifiedLighting: null } }]);
        });

        it('lets the new field win when the account holds both, and drops the old one', async () => {
            await start({ viewers: { nexusLighting: { ambientIntensity: 2 }, modelLighting: { ambientIntensity: 1 } } });
            expect(getPref(PREF.MODEL_LIGHTING, null)).toEqual({ ambientIntensity: 1 });
            await tick(600);
            expect(bodies()[0].viewers).toMatchObject({ modelLighting: { ambientIntensity: 1 } });
            expect(bodies()[0].viewers).not.toHaveProperty('nexusLighting');
        });

        it('takes the old field over the old key of the device, and removes that key', async () => {
            localStorage.setItem(OLD_KEY, JSON.stringify({ ambientIntensity: 3 }));
            await start({ viewers: { nexusLighting: { ambientIntensity: 2 } } });
            expect(getPref(PREF.MODEL_LIGHTING, null)).toEqual({ ambientIntensity: 2 });
            expect(localStorage.getItem(OLD_KEY)).toBeNull();
        });

        it('sends the old key of the device to an account that has neither field', async () => {
            localStorage.setItem(OLD_KEY, JSON.stringify({ ambientIntensity: 3 }));
            await start({ viewers: { splatNavMode: 'fly' } });
            await tick(600);
            expect(bodies()[0].viewers).toMatchObject({ modelLighting: { ambientIntensity: 3 } });
            expect(localStorage.getItem(OLD_KEY)).toBeNull();
        });

        it('sends nothing for an account with the new field only', async () => {
            await start({ ...SYNCED_ACCOUNT, viewers: { modelLighting: { ambientIntensity: 1 } } });
            await tick(600);
            expect(h.reg.patchRequest).not.toHaveBeenCalled();
        });
    });

    it('does not send a reset when logged out', async () => {
        h.auth.isLoggedIn = false;
        await start();
        setPref(PREF.MEASURE_UNIT, 'imperial');
        store.resetSection('units');
        await tick(5000);
        expect(h.reg.patchRequest).not.toHaveBeenCalled();
    });
});
