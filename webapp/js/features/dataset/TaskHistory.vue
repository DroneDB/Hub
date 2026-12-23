<template>
    <div id="task-history" class="task-history-page fill-column">
        <!-- The tab scrolls when its filters leave the table less than its least height (fill-column, app.scss): on a
             phone turned to landscape the filters go up with a scroll and the table, with its header row, takes the
             screen (fill-rest); the pager comes after it -->
        <div class="filters">
            <div class="filter-bar">
                <!-- The filters of the admin Tasks page: each with its x, and Clear filters while one is set -->
                <TaskFilterBar :filters="filterLists" :model-value="filterValues" :filtered="filtered"
                               @update:model-value="setFilters" @change="onFilterChange" @clear="clearFilters">
                    <Button icon="fa-solid fa-arrows-rotate" label="Refresh" severity="secondary" :loading="loading"
                            @click="refreshData" />
                    <span v-if="offer.visible" class="d-inline-block" :title="offer.disabledReason">
                        <Button severity="success" :disabled="!!offer.disabledReason"
                                icon="fa-solid fa-camera"
                                label="Run Photogrammetry" @click="openPhotogrammetryDialog" />
                    </span>
                    <Button v-if="canRunTasks" severity="danger" :disabled="concludedCount === 0" icon="fa-solid fa-trash"
                            label="Clear Concluded" @click="showClearDialog" />
                </TaskFilterBar>
            </div>
        </div>

        <div class="content fill-rest">
            <TasksTable :tasks="filteredTasks" :tools="tools" :loading="loading" :rows="pageSize"
                        :current-page-first="currentPageFirst" :filtered="filtered"
                        :downloading-task-id="downloadingTaskId" :busy-task-ids="[...taskActions.busyIds]"
                        empty-message="No processing tasks have been run for this dataset yet."
                        @clear-filters="clearFilters" @view-log="openLog" @download-result="downloadResult"
                        @cancel="taskActions.cancel" @retry="taskActions.retry" @delete="taskActions.remove" />
        </div>

        <!-- Standalone paginator (outside scrollable area, hidden when < 10 items) -->
        <div v-if="filteredTasks.length >= 10" class="paginator-wrapper">
            <Paginator :rows="pageSize" :total-records="filteredTasks.length" :first="currentPageFirst"
                       :rows-per-page-options="[10, 20, 25, 50, 100]" paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink RowsPerPageDropdown"
                       @page="onPageChange" />
        </div>

        <!-- Log viewer -->
        <TaskLogDialog v-model:visible="logDialogOpen" :title="taskActions.logTitle(logTask)" :log-text="logText"
                       :is-active="logTask && isActive(logTask.state)" @refresh="refreshLog" />

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script>
import { getCurrentInstance } from 'vue';
import { can } from '@/libs/datasetPermissions';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import taskMonitor, { datasetKey } from '@/libs/tasks/taskMonitor';
import { useTaskActions } from '@/composables/useTaskActions';
import { matchesStateFilter } from '@/libs/tasks/taskFormat';
import { foldBuildChildren } from '@/libs/tasks/taskGroups';
import { hasTaskFilters } from '@/libs/tasks/taskFilters';
import TasksTable from '@/features/tasks/TasksTable.vue';
import TaskFilterBar from '@/features/tasks/TaskFilterBar.vue';
import TaskLogDialog from '@/features/tasks/TaskLogDialog.vue';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { deleteConfirmation } from '@/libs/deleteConfirmation';
import { countOf } from '@/libs/format';
import Button from 'primevue/button';
import Paginator from 'primevue/paginator';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { usePhotogrammetry, photogrammetryOffer, openPhotogrammetry } from '@/composables/usePhotogrammetry';

export default {

    components: {
        DialogHost, Button, TasksTable, TaskFilterBar, TaskLogDialog, Paginator
    },

    inject: {
        registerTabChild: { default: null },
        unregisterTabChild: { default: null }
    },

    props: {
        dataset: { type: Object, required: true },
        // The dataset's permissions: starting a task and clearing the list follow the right to build (none grants nothing)
        permissions: { type: Object, default: null }
    },

    setup(props) {
        const { trackHeavyTask } = useHeavyTask();
        const dialogs = useDialogs();
        const confirm = useConfirm(dialogs);
        const formatting = useTaskFormatting();
        // The row actions read the tab when they run: its tool catalog and its reload
        const vm = /** @type {any} */ (getCurrentInstance()?.proxy);
        const taskActions = useTaskActions({
            datasetOf: () => props.dataset,
            deleteTask: task => props.dataset.deleteTask(task.taskId),
            // A row action (Cancel, Retry, Delete) changes its row: the user stays on the page of that row
            refresh: async () => {
                await taskMonitor.forceRefresh(props.dataset);
                await vm.loadTasks({ keepPage: true });
            },
            confirm,
            toolTitle: task => formatting.toolTitle(task.toolId, vm.tools),
            datasetName: () => `${props.dataset.org}/${props.dataset.ds}`
        });
        const photogrammetry = usePhotogrammetry(props.dataset, () => props.permissions);
        return { trackHeavyTask, dialogs, confirm, taskActions, photogrammetry, ...formatting };
    },
    data() {
        return {
            tasks: [],
            filteredTasks: [],
            loading: false,
            selectedState: '',
            selectedTool: '',
            pageSize: 20,
            currentPageFirst: 0,
            downloadingTaskId: null,

            logDialogOpen: false,
            logTask: null,
            logText: ''
        };
    },

    computed: {
        // The tool catalog, for the titles of the tasks
        tools() {
            return this.photogrammetry.tools;
        },
        // Whether Run Photogrammetry is offered, as in the context menu of the files
        offer() {
            return photogrammetryOffer(this.dataset, this.permissions);
        },
        // Running a task and clearing the finished ones belong to whoever may build in the dataset
        canRunTasks() {
            return can('entry.build', this.permissions);
        },
        concludedCount() {
            return this.tasks.filter(t => !this.isActive(t.state)).length;
        },
        hasActiveTasks() {
            return this.tasks.some(t => this.isActive(t.state));
        },
        // A filter hides tasks: the empty state offers Clear filters
        filtered() {
            return hasTaskFilters({ toolId: this.selectedTool || '', state: this.selectedState || '', userId: '' });
        },
        /** The filters of the bar, in its order */
        filterLists() {
            return [
                { key: 'state', ariaLabel: 'Filter by state', options: this.stateOptions },
                { key: 'toolId', ariaLabel: 'Filter by tool', options: this.toolFilterOptions }
            ];
        },
        filterValues() {
            return { state: this.selectedState, toolId: this.selectedTool };
        },
        toolFilterOptions() {
            const opts = [{ label: 'All Tools', value: '' }];
            const seen = new Set();
            this.tasks.forEach(t => {
                if (t.toolId && !seen.has(t.toolId)) {
                    seen.add(t.toolId);
                    opts.push({ label: this.toolTitle(t.toolId, this.tools), value: t.toolId });
                }
            });
            return opts;
        }
    },

    async mounted() {
        // Flag runs before the first await so an unmount during the loads below
        // is observed here and never registers a permanent listener on a
        // destroyed instance
        this._isUnmounted = false;
        await this.photogrammetry.loadTools();
        await this.loadTasks();

        if (this._isUnmounted) return;

        // Background refresh: re-render when the shared task store is polled
        // (taskMonitor polls GET /tasks for this dataset as long as it is open).
        this._onTasksUpdated = (data) => {
            if (data?.dataset && datasetKey(data.dataset) === datasetKey(this.dataset)) {
                this._backgroundReload();
            }
        };
        taskMonitor.on('tasksUpdated', this._onTasksUpdated);

        // Register with TabSwitcher so onTabActivated() is called on tab switch
        if (this.registerTabChild) this.registerTabChild('tasks', this);
    },

    beforeUnmount() {
        this._isUnmounted = true;
        // Unsubscribe from the shared task store
        taskMonitor.off('tasksUpdated', this._onTasksUpdated);

        // Unregister from TabSwitcher
        if (this.unregisterTabChild) this.unregisterTabChild('tasks');

        // Clear the flag so the download button re-enables when leaving the dataset.
        useDatasetSessionStore().setActiveBulkDownload(false);
    },

    methods: {
        /**
         * Reads the rows from the shared store. The page goes back to the first one (a new task is on top), unless
         * `keepPage`: a reload of the same list (a row action, Refresh, the tab shown again) keeps the page the user is
         * on, clamped onto the last one when the list got shorter. The tab is one dataset's, so its list stays the same
         * list across a tab switch.
         * @param {{ keepPage?: boolean }} [options]
         */
        async loadTasks({ keepPage = false } = {}) {
            this.loading = true;
            try {
                // Read from taskMonitor shared store to avoid duplicate DB roundtrips.
                this.tasks = taskMonitor.getTasks(this.dataset) || [];
                this.applyFilters(!keepPage);
            } catch (e) {
                console.error('Failed to load tasks:', e);
                this.tasks = [];
                this.filteredTasks = [];
            } finally {
                this.loading = false;
            }
        },

        async refreshData() {
            // Trigger an immediate fetch from taskMonitor and wait for it to land before reading the store.
            await taskMonitor.forceRefresh(this.dataset);
            await this.loadTasks({ keepPage: true });
        },

        // Called by TabSwitcher when the Tasks tab is activated. Refreshes the task list, on the page it was left on.
        async onTabActivated() {
            await taskMonitor.forceRefresh(this.dataset);
            await this.loadTasks({ keepPage: true });
        },

        // Re-read the shared store after a background poll. Keeps the current
        // page and skips the loading overlay so 2.5 s ticks don't flicker a spinner.
        _backgroundReload() {
            try {
                this.tasks = taskMonitor.getTasks(this.dataset) || [];
                this.applyFilters(false);
            } catch (e) {
                console.error('Failed to reload tasks:', e);
                this.tasks = [];
                this.filteredTasks = [];
            }
        },

        // Wrapper for the filter dropdowns: PrimeVue passes the selected value as the
        // change argument (and 'All States'/'All Tools' are '' — falsy), so rebind to
        // this so a filter change ALWAYS resets pagination to the first page.
        onFilterChange() {
            this.applyFilters();
        },

        // The values the filter bar gives
        setFilters({ state, toolId }) {
            this.selectedState = state;
            this.selectedTool = toolId;
        },

        // Every filter back to all, as the admin page does
        clearFilters() {
            this.selectedState = '';
            this.selectedTool = '';
            this.onFilterChange();
        },

        // Re-render either after a filter change (resetPage = true) or after a
        // background store update (resetPage = false, keeps the current page).
        applyFilters(resetPage = true) {
            let filtered = [...this.tasks];
            // A task queued on a processing node is Enqueued, as the Registry filters it
            if (this.selectedState) filtered = filtered.filter(t => matchesStateFilter(t, this.selectedState));
            if (this.selectedTool) filtered = filtered.filter(t => t.toolId === this.selectedTool);
            // The builds a task started are listed under it with a count, unless the list is the one of the builds
            if (this.selectedTool !== 'build') filtered = foldBuildChildren(filtered, state => this.isActive(state));
            this.filteredTasks = filtered;

            if (resetPage) {
                // Reset to first page when filters change
                this.currentPageFirst = 0;
            } else if (this.currentPageFirst >= filtered.length) {
                // List shrank: clamp onto the last valid page so a background
                // refresh never leaves an empty off-range page.
                this.currentPageFirst = Math.max(0, (Math.ceil(filtered.length / this.pageSize) - 1) * this.pageSize);
            }

            // An active (queued/running) bulk-download task disables the download buttons
            // of the header and the dataset page.
            useDatasetSessionStore().setActiveBulkDownload(this.tasks.some(
                t => t.toolId === 'bulk-download' && this.isActive(t.state)));
        },


        // The window on the whole dataset; a task it starts goes to the top of the list
        async openPhotogrammetryDialog() {
            const started = await openPhotogrammetry({ dialogs: this.dialogs, dataset: this.dataset, paths: [''], trackHeavyTask: this.trackHeavyTask });
            if (started) await this.loadTasks();
        },

        // ---- per-task actions (cancel, retry, delete: useTaskActions) ----

        async downloadResult(task) {
            // Navigate to the authenticated result URL (cookie auth); the server
            // sends Content-Disposition: attachment so the browser downloads it.
            window.location.href = this.dataset.taskResultUrl(task.taskId);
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
                const status = await this.dataset.getTask(this.logTask.taskId);
                this.logText = (status.logTail || []).join('\n');
            } catch (e) {
                this.logText = `Failed to load log: ${e.message}`;
            }
        },

        async showClearDialog() {
            // The server removes their history rows (with the logs) and the results they produced
            if (!await this.confirm(deleteConfirmation({
                kind: 'concluded tasks',
                description: countOf(this.concludedCount, 'concluded task'),
                lost: ['their logs', 'the results they produced that are still available for download']
            }))) return;
            try {
                this.loading = true;
                await this.dataset.clearTasks(this.selectedTool || undefined);
                await taskMonitor.forceRefresh(this.dataset);
                await this.loadTasks({ keepPage: true });
                this.$notify.success('The concluded tasks have been removed.', { summary: 'Tasks cleared' });
            } catch (e) {
                this.$notify.error(e.message, { summary: 'Clear failed' });
            } finally {
                this.loading = false;
            }
        },

        // ---- formatting helpers come from useTaskFormatting() (setup) ----

        // ---- pagination ----

        onPageChange(event) {
            this.currentPageFirst = event.first;
            this.pageSize = event.rows;
        }
    }
};
</script>

<style scoped lang="scss">
.task-history-page {
    height: 100%;
    display: flex;
    flex-direction: column;
}

.filters {
    padding: var(--ddb-spacing-lg);
    background: var(--ddb-bg-hover);
}

/* The table runs edge to edge under the filters, with no padding of its own; its height: fill-rest (app.scss) */
.content {
    overflow: auto;
}

.paginator-wrapper {
    flex-shrink: 0;
    background: var(--p-content-background);
    border-top: 1px solid var(--p-content-border-color);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-lg);
}

.duration {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.duration.running {
    color: var(--ddb-warning-text);
}

</style>
