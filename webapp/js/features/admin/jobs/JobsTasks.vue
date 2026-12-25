<template>
    <div id="jobs-tasks" ref="page" class="jobs-tasks">
        <SystemJobsList v-if="kind === 'system'" :snapshot="snapshot" :paused="paused" :refresh-signal="refreshSignal" />

        <template v-else>
            <!-- One row where the screen allows it: the list below needs the height. The less used filters are in a panel, and
                 every filter that is set shows here, so none hides tasks unseen -->
            <div class="tasks-toolbar d-flex flex-wrap align-items-center gap-2 mb-2">
                <JobKindSwitch kind="tasks" />
                <div class="presets d-flex flex-wrap gap-2" role="group" aria-label="Filter presets">
                    <Button v-for="preset in presets" :key="preset.id" size="small" severity="secondary" rounded :outlined="!preset.on"
                            :icon="preset.icon" :label="preset.label" :aria-pressed="preset.on ? 'true' : 'false'" :data-preset="preset.id"
                            @click="togglePreset(preset)" />
                </div>
                <SearchField v-model="search" label="Search tasks" placeholder="Path, target, dataset or error" class="filter-text"
                             @update:model-value="typeSearch" @enter="applyTyped" @clear="applyTyped" />
                <Button severity="secondary" outlined icon="fa-solid fa-filter" label="Filters" class="open-filters" aria-haspopup="dialog"
                        :badge="activeFilters.length ? String(activeFilters.length) : undefined" @click="event => filterPanel.toggle(event)" />
                <Button v-for="f in activeFilters" :key="f.key" size="small" severity="secondary" rounded icon="fa-solid fa-xmark" icon-pos="right"
                        :label="f.text" :aria-label="`Remove the filter ${f.text}`" class="active-filter" :data-filter="f.key" @click="removeFilter(f.key)" />
                <Button v-if="filtered" severity="secondary" text icon="fa-solid fa-filter-circle-xmark" label="Clear filters"
                        class="clear-filters" @click="clearFilters" />
            </div>

            <Popover ref="filterPanel" aria-label="Filters" @show="focusFilters" @keydown.esc.capture="closeFilters">
                <div ref="filterBox">
                    <TaskFilterBar :filters="filterLists" :model-value="filters" class="filters"
                                   @update:model-value="setFilters" @change="onFilterChange">
                        <InputText v-model="dataset" aria-label="Filter by dataset" placeholder="Dataset slug" autocomplete="off"
                                   class="filter-dataset" @update:model-value="typeSearch" @keyup.enter="applyTyped" />
                        <Select v-for="f in windowLists" :key="f.key" :model-value="filters[f.key] || null" :options="f.options"
                                option-label="label" option-value="value" :placeholder="f.placeholder" :aria-label="f.ariaLabel" show-clear
                                class="filter-window" @update:model-value="value => setWindow(f.key, value)" />
                    </TaskFilterBar>
                </div>
            </Popover>

            <BulkActions :bulk="bulk" :count="selected.length" :actions="BULK_TASK_ACTIONS" @run="runBulk" @clear="selected = []" />

            <MessageBox v-if="loadError" severity="error" class="load-error mb-2">Cannot read the tasks: {{ loadError }}</MessageBox>

            <!-- The rows fill the height (the page size follows it) and the paginator is right below them -->
            <TasksTable v-if="answered || !loadError" ref="table" :tasks="items" :tools="taskTools" :loading="loading" show-owner show-dataset lazy
                        :total-records="total" :first="skip" :rows="pageSize" :filtered="filtered"
                        :sort-field="sortField" :sort-order="sortOrder"
                        :downloading-task-id="downloadingTaskId" :busy-task-ids="[...taskActions.busyIds]"
                        class="tasks-list" selectable row-clickable :selection="selected"
                        empty-message="No tasks match the current filters."
                        @update:selection="rows => (selected = rows)" @row-click="task => jobs.openJob(task.taskId)"
                        @page="onPage" @sort="onSort" @clear-filters="clearFilters" @view-log="openLog" @download-result="downloadResult"
                        @cancel="taskActions.cancel" @retry="taskActions.retry" @delete="taskActions.remove">
                <!-- The size that fits reads "N (fit)": picking it stores no size -->
                <template #paginatorend>
                    <Select :model-value="pageSize" :options="pageSizeChoices" option-label="label" option-value="value"
                            aria-label="Tasks per page" class="page-size-select" @update:model-value="take => onPage({ skip, take })" />
                </template>
            </TasksTable>
        </template>

        <TaskLogDialog v-model:visible="logDialogOpen" :title="taskActions.logTitle(logTask)" :log-text="logText"
                       :is-active="logTask && isActive(logTask.state)" @refresh="refreshLog" />

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script>
import { getCurrentInstance, ref } from 'vue';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import { useTaskActions } from '@/composables/useTaskActions';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useJobsPoll } from '@/composables/useJobsPoll';
import { useBulkJobActions, refreshedSelection } from '@/composables/useBulkJobActions';
import BulkActions from './BulkActions.vue';
import JobKindSwitch from './JobKindSwitch.vue';
import TasksTable from '@/features/tasks/TasksTable.vue';
import TaskFilterBar from '@/features/tasks/TaskFilterBar.vue';
import TaskLogDialog from '@/features/tasks/TaskLogDialog.vue';
import SystemJobsList from './SystemJobsList.vue';
import DialogHost from '@/components/DialogHost.vue';
import MessageBox from '@/components/MessageBox.vue';
import SearchField from '@/components/SearchField.vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import Popover from 'primevue/popover';
import reg from '@/libs/api/sharedRegistry';
import { isForbidden } from '@/libs/ddb/apiError';
import { deniedLocation } from '@/libs/authRoutes';
import {
    customWindow, readTaskFilters, taskFilterKeys, setTaskFilters, hasTaskFilters, isPresetOn, lastPageSkip,
    TASK_FILTER_KEYS, TASK_PAGE_SIZES, TASK_PRESETS, TASK_TIME_WINDOWS
} from '@/libs/tasks/taskFilters';
import { cancelRollbackNote } from '@/libs/tasks/cancelConfirmation';
import { taskTarget } from '@/libs/tasks/taskFormat';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { useJobsConsole } from '@/libs/jobs/context';
import { JOB_QUEUES } from '@/libs/jobs/tabs';
import { currentLocation, replaceQueryKeys } from '@/libs/routeQuery';
import { usePageSize, visibleListHeight, heightOfFirst, averageRowHeight } from '@/composables/usePageSize';
import { pageStart } from '@/libs/pageSize';
import { PREF } from '@/libs/preferences';
import { getAdminPageSize, saveAdminPageSize } from '@/libs/storageUtils';

/** The rate of the reads of the list, with a task in flight and without */
const ACTIVE_RATE_MS = 2500;
const IDLE_RATE_MS = 15000;

/** What the selected tasks offer: the server refuses, task by task, what does not apply */
const BULK_TASK_ACTIONS = /** @type {{ action: import('@/libs/jobs/types').JobActionName }[]} */ (
    [{ action: 'retry' }, { action: 'cancel' }, { action: 'delete' }]);

/** How long after the last key a text filter applies */
const TYPING_MS = 400;

/** @typedef {Pick<import('@/libs/tasks/taskFilters').TaskFilters, typeof TASK_FILTER_KEYS[number]>} TaskFilterValues */

/** The filters with nothing set. @returns {TaskFilterValues} */
const noFilters = () => /** @type {TaskFilterValues} */ (
    { ...Object.fromEntries(TASK_FILTER_KEYS.map(key => [key, ''])), slow: false });

/**
 * The options of a filter list, with the value in force among them: an address may name one that the list does not have
 * (yet), and the list still says which it is.
 * @param {{ label: string, value: string }[]} options
 * @param {string} value
 */
function withValue(options, value) {
    return !value || options.some(o => o.value === value) ? options : [...options, { label: value, value }];
}

/**
 * The Tasks tab of the Jobs console: the tasks of all users and datasets with server-side paging, order and filters,
 * and the switch to the system jobs. Reuses the shared presentational TasksTable and the per-dataset task endpoints for
 * row actions. A row opens the drawer of its job, and the selected rows have the bulk actions (useBulkJobActions). The
 * progress of the running rows follows the live snapshot; the page is read again for everything else.
 */
export default {
    name: 'JobsTasks',

    components: { BulkActions, Button, InputText, MessageBox, Select, Popover, JobKindSwitch, SearchField, SystemJobsList, TasksTable, TaskFilterBar, TaskLogDialog, DialogHost },

    props: jobsTabProps,

    setup(props) {
        // The size the user chose: the address (a link) or what the user kept; none: the rows that fit the height
        const table = ref(null);
        const page = ref(null);
        const filterPanel = ref(/** @type {any} */ (null));
        const filterBox = ref(/** @type {HTMLElement|null} */ (null));
        const sizing = usePageSize({
            height: () => visibleListHeight({
                area: page.value, list: table.value,
                reserved: () => heightOfFirst(table.value, '.p-datatable-thead', 45) + heightOfFirst(table.value, '.p-paginator', 56)
            }),
            // The placeholder rows shown while the first page loads are not the height of task rows: the known one until rows are there
            rowHeight: () => (/** @type {any} */ (table.value)?.tasks?.length ? averageRowHeight(table.value, 'tbody tr', 72) : 72),
            sizes: TASK_PAGE_SIZES,
            initial: readTaskFilters(currentLocation().query).take ?? getAdminPageSize(PREF.ADMIN_TASKS)
        });
        const dialogs = useDialogs();
        const formatting = useTaskFormatting();
        const vm = /** @type {any} */ (getCurrentInstance()?.proxy);
        // Every read of the list goes through it: only the answer of the latest one is shown
        const poll = useJobsPoll(current => vm.loadTasks(current), {
            every: () => (vm.hasActiveTasks ? ACTIVE_RATE_MS : IDLE_RATE_MS),
            paused: () => props.paused,
            refreshSignal: () => props.refreshSignal,
            // The first read waits for the page to be measured
            immediate: false
        });
        const confirm = useConfirm(dialogs);
        const bulk = useBulkJobActions({ confirm, finished: result => vm.afterBulk(result) });
        // The same row actions as the dataset Tasks tab, on the task's own dataset
        const taskActions = useTaskActions({
            datasetOf: task => reg.Organization(task.orgSlug).Dataset(task.dsSlug),
            deleteTask: task => reg.admin.adminDeleteTask(task.taskId),
            refresh: () => poll.now(),
            confirm,
            toolTitle: task => formatting.toolTitle(task.toolId),
            datasetName: task => `${task.orgSlug}/${task.dsSlug}`
        });
        /** State that nothing on the page shows, so it is not reactive */
        const own = {
            /** The first page was measured: a change of the size reads the list again from then on */
            started: false,
            /** The page size of the last read */
            requestedSize: 0,
            typingTimer: /** @type {ReturnType<typeof setTimeout>|undefined} */ (undefined)
        };
        return { dialogs, taskActions, bulk, poll, own, jobs: useJobsConsole(), ...formatting, ...sizing, table, page, filterPanel, filterBox };
    },
    data() {
        // The list as the address has it: a reload or a link opens the same filters, page and order
        const { query } = currentLocation();
        const read = readTaskFilters(query);
        const filters = /** @type {TaskFilterValues} */ (Object.fromEntries(TASK_FILTER_KEYS.map(key => [key, read[key]])));
        return {
            BULK_TASK_ACTIONS,
            /** The selected rows of the page */
            selected: [],
            kind: query.kind === 'system' ? 'system' : 'tasks',

            items: [],
            total: 0,
            // Placeholder rows in an empty list: until the first answer, and for a read the user asked for
            loading: false,
            // The server has answered once: a read that fails later keeps those rows
            answered: false,
            loadError: '',
            skip: read.skip,
            sortField: read.sortField,
            sortOrder: read.sortOrder,
            filters,
            // The two text filters as typed, before they apply
            search: filters.q,
            dataset: filters.dsSlug,

            users: [],
            organizations: [],
            nodes: [],

            logDialogOpen: false,
            logTask: null,
            logText: '',

            downloadingTaskId: null
        };
    },

    computed: {
        userOptions() {
            const opts = [{ label: 'All users', value: '' }];
            this.users.forEach(u => {
                const label = u.email ? `${u.userName} (${u.email})` : u.userName;
                opts.push({ label, value: u.id });
            });
            return opts;
        },
        toolOptions() {
            return [{ label: 'All tools', value: '' }]
                .concat(this.taskTools.map(t => ({ label: t.title || t.id, value: t.id })));
        },
        /** The lists of the panel, in its order; a filter that is set reads "name: value" in the toolbar */
        filterLists() {
            const list = (key, name, options, search = false) =>
                ({ key, name, ariaLabel: `Filter by ${name.toLowerCase()}`, search, options: withValue(options, this.filters[key]) });
            const all = (label, values) => [{ label, value: '' }, ...values];
            return [
                list('state', 'State', this.stateOptions),
                list('toolId', 'Tool', this.toolOptions),
                list('queue', 'Queue', all('All queues', JOB_QUEUES.map(q => ({ label: q, value: q })))),
                list('orgSlug', 'Organization',
                    all('All organizations', this.organizations.map(o => ({ label: o.name || o.slug, value: o.slug }))), true),
                list('userId', 'User', this.userOptions, true),
                list('nodeId', 'Node', all('Any node', this.nodes.map(n => ({ label: n.title || n.id, value: n.id })))),
                list('waiting', 'Wait', all('Any wait', [{ label: 'Waits for a node', value: 'node' }])),
                list('slow', 'Run time', all('Any run time', [{ label: 'Slow runs', value: true }]))
            ];
        },
        /** The two date filters: a window of the address that is no relative one reads as its dates */
        windowLists() {
            return [['created', 'Created'], ['finished', 'Finished']].map(([key, name]) => {
                const options = TASK_TIME_WINDOWS.map(w => ({ label: `${name}: ${w.label}`, value: w.value }));
                const value = this.filters[key];
                const dates = value ? customWindow(value) : null;
                if (dates) options.push({ label: `${name}: ${this.formatDateTime(dates.from)} to ${this.formatDateTime(dates.to)}`, value });
                return { key, options, placeholder: `${name}: any time`, ariaLabel: `Filter by time ${name.toLowerCase()}` };
            });
        },
        /** The filters that are set, as the toolbar names them; the search is in its own field there */
        activeFilters() {
            const labelOf = f => f.options.find(o => o.value === this.filters[f.key])?.label;
            return [
                ...this.filterLists.map(f => ({ key: f.key, text: `${f.name}: ${labelOf(f)}` })),
                { key: 'dsSlug', text: `Dataset: ${this.filters.dsSlug}` },
                ...this.windowLists.map(f => ({ key: f.key, text: labelOf(f) }))
            ].filter(f => this.filters[f.key]);
        },
        presets() {
            return TASK_PRESETS.map(preset => ({ ...preset, on: isPresetOn(this.filters, preset.filters) }));
        },
        /** A filter hides tasks: the empty state offers Clear filters, and so does the toolbar */
        filtered() {
            return hasTaskFilters(this.filters);
        },
        hasActiveTasks() {
            return this.items.some(t => this.isActive(t.state));
        }
    },

    watch: {
        // The size that fits changed (the window was resized): the page that holds the first task shown
        pageSize(size) {
            if (!this.own.started || size === this.own.requestedSize) return;
            this.skip = pageStart(this.skip, size);
            this.keepInAddress();
            this.reload();
        },
        refreshSignal() {
            this.loading = true;
        },
        // The progress and the phase of the running rows follow the snapshot between two reads of the page
        snapshot(snapshot) {
            const running = new Map((snapshot?.running ?? []).map(job => [job.jobId, job]));
            for (const row of this.items) {
                const job = row.state === 'Processing' ? running.get(row.taskId) : undefined;
                if (job) Object.assign(row, { progressPercent: job.progressPercent ?? null, phaseMessage: job.phaseMessage ?? null });
            }
        }
    },

    async mounted() {
        if (this.kind === 'system') return;
        this.loadOptions();
        // The table and its header are on the page (placeholder rows) before the first request: the first page is
        // measured on them, so it asks for the size that fits once
        this.loading = true;
        await this.$nextTick();
        // An address without a page size holds the offset of its first task: the page of the size that fits holds it
        this.measurePageSize();
        const start = pageStart(this.skip, this.pageSize);
        if (start !== this.skip) {
            this.skip = start;
            this.keepInAddress();
        }
        this.own.started = true;
        await this.poll.now();
        // The rows are on the page: their height may differ from the one expected, and so the size that fits
        await this.$nextTick();
        this.measurePageSize();
    },

    beforeUnmount() {
        clearTimeout(this.own.typingTimer);
    },

    methods: {
        /** What the lists of users, organizations and nodes offer; a list that cannot be read offers no choice */
        loadOptions() {
            const read = async (what, key, request) => {
                try {
                    this[key] = await request() || [];
                } catch (e) {
                    console.error(`Failed to load ${what}:`, e);
                }
            };
            read('users', 'users', () => reg.admin.usersDetailed());
            read('organizations', 'organizations', async () => (await reg.orgs.getOrganizations()).map(o => o.org));
            read('processing nodes', 'nodes', async () => (await reg.admin.jobsServers()).nodes);
        },

        /** A read the user asked for (the periodic ones are of the poll) */
        reload() {
            this.loading = true;
            return this.poll.now();
        },

        /**
         * One page of tasks. `current` says whether this is still the latest read: an older answer arriving later is dropped.
         * @param {() => boolean} current
         */
        async loadTasks(current) {
            this.own.requestedSize = this.pageSize;
            try {
                const res = await reg.admin.adminTasks({
                    ...setTaskFilters(this.filters),
                    skip: this.skip,
                    take: this.pageSize,
                    sortField: this.sortField,
                    sortOrder: this.sortOrder === 1 ? 'asc' : 'desc'
                });
                if (!current()) return;
                this.items = (res && res.items) || [];
                this.total = (res && res.total) || 0;
                this.answered = true;
                this.loadError = '';
                this.selected = refreshedSelection(this.selected, this.items, 'taskId');
                // Past the end (a link to a page the list no longer has): the last page, in the address too
                if (this.total > 0 && this.skip >= this.total) {
                    this.skip = lastPageSkip(this.total, this.pageSize);
                    this.keepInAddress();
                    await this.poll.now();
                    return;
                }
            } catch (e) {
                if (!current()) return;
                console.error('Failed to load tasks:', e);
                // The server refuses the admin rights the client believed in: home, saying why
                if (isForbidden(e)) {
                    this.$router.push(deniedLocation('AdminJobs')).catch(() => { });
                    return;
                }
                this.loadError = e.message;
            }
            if (current()) this.loading = false;
        },

        /** Writes the filters, the page and the order in the address (no new history entry) */
        keepInAddress() {
            replaceQueryKeys(taskFilterKeys({
                ...this.filters,
                skip: this.skip, take: this.pageChoice, sortField: this.sortField, sortOrder: this.sortOrder === 1 ? 1 : -1
            }));
        },

        onFilterChange() {
            // The selection is of the list that was shown
            this.selected = [];
            this.skip = 0;
            this.keepInAddress();
            this.reload();
        },

        /** The values the filter bar gives: a list that was cleared gives '' */
        setFilters(values) {
            Object.assign(this.filters, values, { slow: !!values.slow });
        },

        setWindow(key, value) {
            this.filters[key] = value ?? '';
            this.onFilterChange();
        },

        /** A key in a text filter: it applies once the typing stops */
        typeSearch() {
            clearTimeout(this.own.typingTimer);
            this.own.typingTimer = setTimeout(this.applyTyped, TYPING_MS);
        },

        applyTyped() {
            clearTimeout(this.own.typingTimer);
            const q = this.search.trim();
            const dsSlug = this.dataset.trim();
            if (q === this.filters.q && dsSlug === this.filters.dsSlug) return;
            Object.assign(this.filters, { q, dsSlug });
            this.onFilterChange();
        },

        /** Shows exactly these filters */
        replaceFilters(filters) {
            clearTimeout(this.own.typingTimer);
            this.filters = { ...noFilters(), ...filters };
            this.search = this.filters.q;
            this.dataset = this.filters.dsSlug;
            this.onFilterChange();
        },

        /** The panel opens with the focus on its first filter */
        focusFilters() {
            /** @type {HTMLElement|null|undefined} */ (this.filterBox?.querySelector('[role="combobox"]'))?.focus();
        },

        /**
         * Escape closes the panel, and the focus goes back to its button. A list keeps the key for itself, also when it is
         * closed, so the panel takes it first, unless a list is open: then it closes that list.
         * @param {KeyboardEvent} event
         */
        closeFilters(event) {
            if (/** @type {HTMLElement} */ (event.target).getAttribute('aria-expanded') === 'true') return;
            event.stopPropagation();
            this.filterPanel.hide();
            this.page.querySelector('.open-filters')?.focus();
        },

        /** One filter back to all, from the toolbar */
        removeFilter(key) {
            this.replaceFilters({ ...setTaskFilters(this.filters), [key]: noFilters()[key] });
        },

        togglePreset(preset) {
            this.replaceFilters(preset.on ? {} : preset.filters);
        },

        /** Every filter back to all */
        clearFilters() {
            this.replaceFilters({});
        },

        /** A page, or a page size: the user's choice is kept, and the page that holds the first task shown stays shown */
        onPage({ skip, take }) {
            const resized = take !== this.pageSize;
            if (resized) {
                this.choosePageSize(take);
                saveAdminPageSize(PREF.ADMIN_TASKS, this.pageChoice);
            }
            this.skip = resized ? pageStart(this.skip, take) : skip;
            this.selected = [];
            this.keepInAddress();
            this.reload();
        },

        /** A column to order by (createdAt, state, toolId): back to the first page */
        onSort({ field, order }) {
            this.sortField = field;
            this.sortOrder = order === 1 ? 1 : -1;
            this.selected = [];
            this.skip = 0;
            this.keepInAddress();
            this.reload();
        },

        runBulk(action) {
            const items = this.selected.map(task => ({
                id: task.taskId,
                label: [this.toolTitle(task.toolId), taskTarget(task), `(${task.orgSlug}/${task.dsSlug})`].filter(Boolean).join(' ')
            }));
            const warnings = action === 'cancel' ? [...new Set(this.selected.map(cancelRollbackNote).filter(Boolean))] : [];
            return this.bulk.run(action, items, { warnings });
        },

        /** The rows the action was done on are not selected any more; the refused ones still are */
        afterBulk({ done }) {
            this.selected = this.selected.filter(task => !done.includes(task.taskId));
            return this.poll.now();
        },

        // Per-task actions (cancel, retry, delete: useTaskActions) reuse the per-dataset endpoints, which
        // authorize admins via dataset ownership.
        datasetFor(task) {
            return reg.Organization(task.orgSlug).Dataset(task.dsSlug);
        },

        async downloadResult(task) {
            // Navigate to the authenticated result URL (cookie auth); the server
            // sends Content-Disposition: attachment so the browser downloads it.
            window.location.href = this.datasetFor(task).taskResultUrl(task.taskId);
        },

        async openLog(task) {
            this.logTask = task;
            this.logText = '';
            this.logDialogOpen = true;
            await this.refreshLog();
        },

        async refreshLog() {
            if (!this.logTask) return;
            try {
                const status = await this.datasetFor(this.logTask).getTask(this.logTask.taskId);
                this.logText = (status.logTail || []).join('\n');
            } catch (e) {
                this.logText = `Failed to load log: ${e.message}`;
            }
        }
    }
};
</script>

<style scoped>
/* The list takes the height that the page leaves it: a row has many columns, and on a very wide screen TasksTable gives
   the short ones the width of their content, so only Tool grows */
.jobs-tasks {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
}

.filter-text {
    flex: 0 1 20rem;
    min-width: 12rem;
}

/* The panel: as many columns as it has room for */
.filters {
    width: min(44rem, calc(100vw - 4rem));
}

.filters :deep(.filter-select),
.filter-dataset,
.filter-window {
    flex: 1 1 12rem;
    min-width: 0;
}

/* On a phone the search takes the row that the Filters button leaves it, and the panel has two columns */
@media only screen and (max-width: 575.98px) {
    .filters :deep(.filter-select),
    .filter-dataset,
    .filter-window {
        flex-basis: 40%;
    }

    .filter-text {
        flex: 1 1 10rem;
    }
}

/* The rows keep their height: the paginator is right below the last one. The table shrinks, and its
   rows scroll above the paginator, only when they are more than the screen holds */
.tasks-list {
    flex: 0 1 auto;
    min-height: 18rem;
}
</style>
