// @ts-check
/**
 * The filters, the page and the order of the admin task list (the Tasks tab of the Jobs console), as the page keeps
 * them in the address (`?toolId=&state=&userId=&...&skip=&take=&sortField=&sortOrder=`): a reload or a shared link
 * shows the same list. A key at its default is left out of the address. The same keys, with the same values, are
 * those of GET /sys/tasks, so a count and the list behind its link use one rule.
 */

import { pageStart } from '@/libs/pageSize';

/** The columns the server orders by (the whitelist of the Registry) */
export const TASK_SORT_FIELDS = Object.freeze(['createdAt', 'state', 'toolId']);

/** The page sizes of the list that the paginator offers next to the one that fits the height */
export const TASK_PAGE_SIZES = Object.freeze([10, 25, 50, 100]);

const DEFAULT_SORT_FIELD = 'createdAt';
const DEFAULT_SORT_ORDER = -1;

/** The keys that hide tasks, in the address and in the request; the page and the order do not */
export const TASK_FILTER_KEYS = Object.freeze(/** @type {const} */ ([
    'toolId', 'state', 'userId', 'waiting', 'queue', 'orgSlug', 'dsSlug', 'nodeId', 'created', 'finished', 'slow', 'q'
]));

/** The relative windows of `created` and `finished`; a window may also be `<from>..<to>` */
export const TASK_TIME_WINDOWS = Object.freeze([
    { value: '1h', label: 'last hour' },
    { value: '24h', label: 'last 24 hours' },
    { value: '7d', label: 'last 7 days' },
    { value: '30d', label: 'last 30 days' }
]);

/** The one-click filters of the list: each replaces every filter with its own */
export const TASK_PRESETS = Object.freeze([
    { id: 'running', label: 'Running', icon: 'fa-solid fa-gear', filters: { state: 'Processing' } },
    { id: 'waiting-slot', label: 'Waiting for a slot', icon: 'fa-solid fa-user-clock', filters: { state: 'Waiting' } },
    { id: 'queued', label: 'Queued', icon: 'fa-solid fa-list-ol', filters: { state: 'Enqueued' } },
    { id: 'failed-24h', label: 'Failed, 24 h', icon: 'fa-solid fa-xmark', filters: { state: 'Failed', finished: '24h' } },
    { id: 'slow', label: 'Slow', icon: 'fa-solid fa-gauge-high', filters: { slow: true } }
]);

/** The times the server reads in a window: a date, or a date and a time to the minute at least, and an offset of 14 h at most */
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})(?:T((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,7})?)?)(Z|[+-](?:0\d|1[0-3]):?[0-5]\d|[+-]14:?00)?)?$/;

/**
 * The instant of a time of a window, null when the server would refuse it. Without an offset it is UTC, where the
 * browser would take a date with a time for local time.
 * @param {string} text
 * @returns {Date|null}
 */
function instantOf(text) {
    const [, day, time = '00:00', offset = 'Z'] = ISO_TIME.exec(text) ?? [];
    if (!day) return null;
    // A day that its month does not have is none here, and one of the next month to some browsers
    const midnight = new Date(`${day}T00:00Z`);
    if (Number.isNaN(midnight.getTime()) || !midnight.toISOString().startsWith(day)) return null;
    return new Date(`${day}T${time}${offset.replace(/(\d{2})(\d{2})$/, '$1:$2')}`);
}

/**
 * The two instants of a window `<from>..<to>`, null for any other text and when from is not before to.
 * @param {string} value
 * @returns {{ from: Date, to: Date }|null}
 */
export function customWindow(value) {
    const times = value.split('..');
    const [from, to] = times.map(instantOf);
    return times.length === 2 && from && to && from < to ? { from, to } : null;
}

/**
 * Whether `value` is a window the server accepts: a relative one, or `<from>..<to>`.
 * @param {string} value
 */
const isTimeWindow = value => TASK_TIME_WINDOWS.some(w => w.value === value) || customWindow(value) !== null;

/**
 * @typedef {object} TaskFilters
 * @property {string} toolId  '' for all tools
 * @property {string} state   '' for all states
 * @property {string} userId  '' for all users
 * @property {string} waiting  'node': only the tasks that wait for a processing node; '' for any
 * @property {string} queue   '' for all queues
 * @property {string} orgSlug  '' for all organizations
 * @property {string} dsSlug  '' for all datasets
 * @property {string} nodeId  '' for any node
 * @property {string} created  a window of creation (isTimeWindow), '' for any time
 * @property {string} finished  a window of the finish, '' for any time
 * @property {boolean} slow   only the runs longer than usual for their tool
 * @property {string} q       part of the path, target, dataset or error; '' for no search
 * @property {number} skip  the offset of the first task of the page
 * @property {number|null} take  the page size the user chose; null: the size that fits the height
 * @property {string} sortField  one of TASK_SORT_FIELDS
 * @property {1|-1} sortOrder    1 ascending, -1 descending
 */

/** @param {any} value the first value of a query key */
const first = value => (Array.isArray(value) ? value[0] : value);

/**
 * The filters of an address' query; anything that is not valid is the default. `take` is in the address
 * only when the user chose a page size (null otherwise: the size that fits the height is calculated when
 * the page is mounted). With a `take`, `skip` is the start of the page it falls in; without one it is the
 * offset as it was written, and the page rounds it (`pageStart`, libs/pageSize.js) to the size it calculated.
 * @param {Record<string, any>} query
 * @returns {TaskFilters}
 */
export function readTaskFilters(query = {}) {
    const text = key => (typeof first(query[key]) === 'string' ? first(query[key]) : '');
    const skip = Number.parseInt(text('skip'), 10);
    const take = Number.parseInt(text('take'), 10);
    const sortField = text('sortField');
    const window = key => (isTimeWindow(text(key)) ? text(key) : '');
    const size = TASK_PAGE_SIZES.includes(take) ? take : null;
    const offset = Number.isInteger(skip) && skip > 0 ? skip : 0;
    return {
        toolId: text('toolId'),
        state: text('state'),
        userId: text('userId'),
        waiting: text('waiting') === 'node' ? 'node' : '',
        queue: text('queue'),
        orgSlug: text('orgSlug'),
        dsSlug: text('dsSlug'),
        nodeId: text('nodeId'),
        created: window('created'),
        finished: window('finished'),
        slow: text('slow') === '1',
        q: text('q'),
        // The start of a page: an offset inside a page (?skip=7) is the page it falls in
        skip: size ? pageStart(offset, size) : offset,
        take: size,
        sortField: TASK_SORT_FIELDS.includes(sortField) ? sortField : DEFAULT_SORT_FIELD,
        sortOrder: text('sortOrder') === 'asc' ? 1 : DEFAULT_SORT_ORDER
    };
}

/**
 * The query keys to write for `filters` (replaceQueryKeys): null removes a key at its default.
 * @param {TaskFilters} filters
 * @returns {Record<string, string|null>}
 */
export function taskFilterKeys(filters) {
    return {
        ...Object.fromEntries(TASK_FILTER_KEYS.map(key => {
            const value = filters[key];
            return [key, key === 'slow' ? (value ? '1' : null) : /** @type {string} */ (value) || null];
        })),
        skip: filters.skip > 0 ? String(filters.skip) : null,
        // A size the user chose stays in the address, even 10; the size that fits the height does not
        take: filters.take != null ? String(filters.take) : null,
        sortField: filters.sortField !== DEFAULT_SORT_FIELD ? filters.sortField : null,
        sortOrder: filters.sortOrder === 1 ? 'asc' : null
    };
}

/**
 * The start of the last page of `total` tasks, `take` a page: where a list whose `skip` is past the end
 * (a link to page 100 of a list that has since shrunk) goes back to.
 * @param {number} total
 * @param {number} take
 * @returns {number}
 */
export function lastPageSkip(total, take) {
    if (!(total > 0) || !(take > 0)) return 0;
    return Math.floor((total - 1) / take) * take;
}

/**
 * The filters that are set, as AdminApi.adminTasks takes them.
 * @param {Partial<TaskFilters>} filters
 * @returns {Record<string, any>}
 */
export function setTaskFilters(filters) {
    return Object.fromEntries(TASK_FILTER_KEYS.filter(key => filters[key]).map(key => [key, filters[key]]));
}

/**
 * Whether a filter hides tasks; the page and the order do not.
 * @param {Partial<TaskFilters>} filters
 */
export function hasTaskFilters(filters) {
    return Object.keys(setTaskFilters(filters)).length > 0;
}

/**
 * Whether the filters are exactly those of a preset.
 * @param {Partial<TaskFilters>} filters
 * @param {Partial<TaskFilters>} preset
 */
export function isPresetOn(filters, preset) {
    const set = setTaskFilters(filters);
    const wanted = setTaskFilters(preset);
    return Object.keys(set).length === Object.keys(wanted).length && Object.entries(wanted).every(([key, value]) => set[key] === value);
}
