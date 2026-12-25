<template>
    <div class="tasks-table" :class="{ 'with-names': showDataset || showOwner, 'rows-clickable': rowClickable }">
        <!-- Skeleton while first load is in flight -->
        <DataTable v-if="loading && tasks.length === 0" :value="skeletonRows" striped-rows :class="STACKED_TABLE_CLASS">
            <Column header="State" class="col-fit" v-bind="stackedColumn('State')"><template #body><Skeleton width="2rem" height="1.5rem" /></template></Column>
            <Column header="Tool" class="col-tool" v-bind="stackedColumn()"><template #body><Skeleton width="12rem" /></template></Column>
            <Column v-if="showDataset" header="Dataset" class="col-fit" v-bind="stackedColumn('Dataset', 'md')"><template #body><Skeleton width="8rem" /></template></Column>
            <Column v-if="showOwner" header="Owner" class="col-fit" v-bind="stackedColumn('Owner', 'xl')"><template #body><Skeleton width="5rem" /></template></Column>
            <Column header="Progress" class="col-progress" v-bind="stackedColumn('Progress', 'md')"><template #body><Skeleton width="100%" /></template></Column>
            <Column header="Created" class="col-fit" v-bind="stackedColumn('Created', 'lg')"><template #body><Skeleton width="10rem" /></template></Column>
            <Column header="Duration" class="col-fit" v-bind="stackedColumn('Duration', 'lg')"><template #body><Skeleton width="4rem" /></template></Column>
            <Column header="Actions" class="col-fit" v-bind="stackedColumn()"><template #body><Skeleton width="10rem" /></template></Column>
        </DataTable>

        <!-- Empty state -->
        <EmptyState v-else-if="tasks.length === 0" title="No tasks found" :filtered="filtered" :clear-label="filtered ? 'Clear filters' : ''"
                    @clear="$emit('clear-filters')">
            <p>{{ emptyMessage }}</p>
        </EmptyState>

        <!-- Task table -->
        <DataTable v-else :value="slicedTasks" striped-rows row-hover :class="STACKED_TABLE_CLASS"
                   :lazy="lazy" :total-records="lazy ? totalRecords : undefined" :first="lazy ? first : undefined"
                   :sort-field="lazy ? sortField : 'createdAt'" :sort-order="lazy ? sortOrder : -1"
                   scrollable scroll-height="flex"
                   :data-key="selectable ? 'taskId' : undefined" :selection="selectable ? selection : undefined"
                   :paginator="lazy"
                   :paginator-template="`FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink${$slots.paginatorend ? '' : ' RowsPerPageDropdown'}`"
                   :rows="lazy ? rows : undefined"
                   :rows-per-page-options="lazy && !$slots.paginatorend ? rowsPerPageOptions : undefined"
                   :page-link-size="3" @page="onPage" @sort="onSort" @row-click="onRowClick"
                   @update:selection="rows => $emit('update:selection', rows)">
            <!-- The parent's own page size select in place of the paginator's (Admin > Tasks labels the size that fits) -->
            <template v-if="$slots.paginatorend" #paginatorend><slot name="paginatorend" /></template>
            <Column v-if="selectable" selection-mode="multiple" class="col-fit col-select" v-bind="stackedColumn()" />
            <Column field="state" header="State" sortable class="col-fit" v-bind="stackedColumn('State', undefined, {}, sortableHeaderPt(stacked))">
                <template #body="slotProps">
                    <Tag :severity="stateTag(slotProps.data).severity"
                         :pt="{ root: { title: stateTag(slotProps.data).title, 'aria-label': stateTag(slotProps.data).label } }">
                        <i :class="stateTag(slotProps.data).icon" style="font-size: 1rem;" />
                    </Tag>
                </template>
            </Column>
            <Column field="toolId" header="Tool" sortable class="col-tool" v-bind="stackedColumn(undefined, undefined, {}, sortableHeaderPt(stacked))">
                <template #body="slotProps">
                    <div class="tool-cell" :title="taskTarget(slotProps.data)">
                        <!-- The keyboard's way into a row that a click opens -->
                        <RowOpenButton v-if="rowClickable" :aria-label="openLabel(slotProps.data)"
                                       @click="$emit('row-click', slotProps.data)">{{ toolTitle(slotProps.data.toolId, tools) }}</RowOpenButton>
                        <strong v-else>{{ toolTitle(slotProps.data.toolId, tools) }}</strong>
                        <span class="muted"> v{{ slotProps.data.version }}</span>
                        <small v-if="taskTarget(slotProps.data)" class="path-details">{{ targetText(slotProps.data) }}</small>
                        <!-- On a phone the card has the room for the whole target -->
                        <small v-if="taskTarget(slotProps.data)" class="path-full">{{ fullTargetText(slotProps.data) }}</small>
                        <!-- The node a processing task ran on, as the server words it for this reader ("title @ host" for a writer, the title for the others) -->
                        <small v-if="slotProps.data.nodeLabel" class="node-label" data-testid="node-label">Node: {{ slotProps.data.nodeLabel }}</small>
                        <!-- The builds this task started: one line with their count -->
                        <small v-if="slotProps.data.childBuilds" class="child-builds">{{ childBuildsText(slotProps.data.childBuilds) }}</small>
                    </div>
                </template>
            </Column>
            <Column v-if="showDataset" header="Dataset" class="col-fit" v-bind="stackedColumn('Dataset', 'md')">
                <template #body="slotProps">
                    <!-- In a new tab: the list keeps its place -->
                    <RouterLink class="dataset-cell" :to="datasetLocation({ org: slotProps.data.orgSlug, ds: slotProps.data.dsSlug })"
                                target="_blank" rel="noopener" :aria-label="`${slotProps.data.orgSlug}/${slotProps.data.dsSlug} (opens in a new tab)`"
                                :title="`${slotProps.data.orgSlug}/${slotProps.data.dsSlug}`">{{ slotProps.data.orgSlug }}/{{ slotProps.data.dsSlug }}</RouterLink>
                </template>
            </Column>
            <Column v-if="showOwner" header="Owner" class="col-fit" v-bind="stackedColumn('Owner', 'xl')">
                <template #body="slotProps">
                    <span class="owner-cell" :title="slotProps.data.owner || slotProps.data.userId || 'System'">{{ slotProps.data.owner || slotProps.data.userId || 'System' }}</span>
                </template>
            </Column>
            <Column header="Progress" class="col-progress" v-bind="stackedColumn('Progress', 'md')">
                <template #body="slotProps">
                    <div v-if="progressKind(slotProps.data) === 'waiting'" class="waiting-for-files"
                         :title="stateTag(slotProps.data).title">
                        <Tag severity="warn" icon="fa-solid fa-hourglass-half" :value="stateTag(slotProps.data).label" />
                        <small v-if="stateTag(slotProps.data).files.length" class="missing-files">{{ stateTag(slotProps.data).files.join(', ') }}</small>
                    </div>
                    <div v-else-if="progressKind(slotProps.data) === 'failed'" class="task-failed">
                        <Tag severity="danger" icon="fa-solid fa-triangle-exclamation" value="Failed" />
                        <small class="error-text" :title="slotProps.data.errorType || undefined">{{ failureText(slotProps.data) }}</small>
                    </div>
                    <div v-else-if="progressKind(slotProps.data) === 'cancelled'" class="task-cancelled"
                         :title="stateTag(slotProps.data).title">
                        <Tag severity="secondary" icon="fa-solid fa-ban" :value="cancelledText(slotProps.data)" />
                        <small v-if="slotProps.data.phaseMessage" class="muted">{{ slotProps.data.phaseMessage }}</small>
                    </div>
                    <div v-else-if="progressKind(slotProps.data) === 'node'" class="task-queued"
                         :title="stateTag(slotProps.data).title">
                        <Tag severity="info" icon="fa-regular fa-clock" :value="stateTag(slotProps.data).label" />
                    </div>
                    <!-- A task that waits its turn says so with the label of its state, and what it waits behind -->
                    <div v-else-if="progressKind(slotProps.data) === 'queued'" class="task-queued"
                         :title="stateTag(slotProps.data).title">
                        <Tag severity="info" icon="fa-regular fa-clock" :value="stateTag(slotProps.data).label" />
                        <small v-if="queuedDetail(slotProps.data)" class="muted queued-reason" data-testid="queued-reason">{{ fullPath(queuedDetail(slotProps.data)) }}</small>
                    </div>
                    <!-- A task that is done says so: a full bar adds nothing -->
                    <div v-else-if="progressKind(slotProps.data) === 'done'" class="task-done">Done</div>
                    <div v-else-if="progressKind(slotProps.data) === 'bar'" class="task-progress">
                        <!-- The percent is text of its own: the bar's own label is clipped at 1-9 % -->
                        <div class="task-bar">
                            <ProgressBar :value="progressValue(slotProps.data)" :mode="barMode(slotProps.data)"
                                         :show-value="false" style="height: 1rem;" />
                            <span v-if="barMode(slotProps.data) === 'determinate'" class="task-percent">{{ progressValue(slotProps.data) }}%</span>
                        </div>
                        <small v-if="slotProps.data.phaseMessage" class="muted">{{ slotProps.data.phaseMessage }}</small>
                    </div>
                    <div v-else class="muted">-</div>
                </template>
            </Column>
            <Column field="createdAt" header="Created" sortable class="col-fit" v-bind="stackedColumn('Created', 'lg', {}, sortableHeaderPt(stacked))">
                <template #body="slotProps">
                    <div class="date-time">
                        <div>{{ formatDateTime(slotProps.data.createdAt) }}</div>
                        <small class="relative-time">{{ getRelativeTime(slotProps.data.createdAt) }}</small>
                    </div>
                </template>
            </Column>
            <Column header="Duration" class="col-fit" v-bind="stackedColumn('Duration', 'lg')">
                <template #body="slotProps">
                    <div v-if="isActive(slotProps.data.state)" class="duration running" title="Running time">
                        <i class="fa-solid fa-stopwatch" /> {{ runningTime(slotProps.data) }}
                    </div>
                    <div v-else-if="taskDuration(slotProps.data)" class="duration" title="Total duration">
                        {{ taskDuration(slotProps.data) }}
                    </div>
                    <div v-else class="muted">-</div>
                    <small v-if="taskWaiting(slotProps.data)" class="muted task-waiting" title="Time in the queue before it started"
                           data-testid="task-waiting">waited {{ taskWaiting(slotProps.data) }}</small>
                </template>
            </Column>
            <Column header="Actions" class="col-fit col-actions" v-bind="stackedColumn()">
                <template #body="slotProps">
                    <div class="task-actions">
                        <Button v-if="offers(slotProps.data, 'viewLog')" size="small" severity="secondary" icon="fa-solid fa-terminal"
                                title="View log" aria-label="View log" @click="$emit('view-log', slotProps.data)" />
                        <Button v-if="offers(slotProps.data, 'viewLog') && canDownloadResult(slotProps.data, tools)" size="small" icon="fa-solid fa-download"
                                label="Result" :title="resultAvailabilityHint(slotProps.data)"
                                :loading="slotProps.data.taskId === downloadingTaskId"
                                :disabled="slotProps.data.taskId === downloadingTaskId"
                                @click="$emit('download-result', slotProps.data)" />
                        <Button v-if="offers(slotProps.data, 'cancel')" size="small" severity="secondary"
                                icon="fa-solid fa-stop" title="Cancel" aria-label="Cancel" :disabled="isBusy(slotProps.data)" @click="$emit('cancel', slotProps.data)" />
                        <Button v-if="offers(slotProps.data, 'retry')" size="small" severity="secondary"
                                icon="fa-solid fa-rotate-right" title="Run again from the beginning" aria-label="Retry"
                                :disabled="isBusy(slotProps.data)" @click="$emit('retry', slotProps.data)" />
                        <Button v-if="offers(slotProps.data, 'delete')" size="small" severity="danger"
                                icon="fa-solid fa-trash" title="Delete from history" aria-label="Delete from history" @click="$emit('delete', slotProps.data)" />
                    </div>
                </template>
            </Column>
        </DataTable>
    </div>
</template>

<script>
import { RouterLink } from 'vue-router';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import Button from 'primevue/button';
import Tag from 'primevue/tag';
import DataTable from 'primevue/datatable';
import Column from 'primevue/column';
import Skeleton from 'primevue/skeleton';
import ProgressBar from 'primevue/progressbar';
import EmptyState from '@/components/EmptyState.vue';
import RowOpenButton from '@/components/RowOpenButton.vue';
import { stackedColumn, sortableHeaderPt, STACKED_TABLE_CLASS } from '@/libs/responsiveColumns';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { datasetLocation } from '@/libs/dataset/datasetLinks';
import { isWaitingForFiles, isWaitingForNode, isCancelled, queuedDetail } from '@/libs/tasks/taskFormat';
import { childBuildsText } from '@/libs/tasks/taskGroups';
import { isActiveState } from '@/libs/tasks/taskStates';
import { offersAction } from '@/composables/useTaskActions';

/**
 * Presentational task table shared by the per-dataset Task History tab and the
 * admin Tasks dashboard. Contains no fetch logic: data, loading and
 * paging are driven by the parent via props/events. The action buttons of a row
 * are the ones the server lists in its `actions`; the parent runs
 * them through useTaskActions. A parent may ask for a selection of rows (`selectable`, `selection`) and for rows that
 * open on a click (`row-clickable`); without them the table has neither.
 */
export default {
    name: 'TasksTable',

    components: { Button, EmptyState, RowOpenButton, Tag, DataTable, Column, Skeleton, ProgressBar, RouterLink },


    props: {
        tasks: { type: Array, default: () => [] },
        tools: { type: Array, default: () => [] },
        loading: { type: Boolean, default: false },
        showOwner: { type: Boolean, default: false },
        showDataset: { type: Boolean, default: false },
        lazy: { type: Boolean, default: false },
        totalRecords: { type: Number, default: 0 },
        // The offset of the page the lazy table shows (the parent's skip): the paginator marks that page
        first: { type: Number, default: 0 },
        rows: { type: Number, default: 10 },
        emptyMessage: { type: String, default: 'No processing tasks have been run yet.' },
        // The list is empty because filters hide tasks: the empty state offers 'Clear filters'
        filtered: { type: Boolean, default: false },
        // The server-side order of a lazy table: a field of the whitelist (createdAt, state, toolId) and 1 / -1
        sortField: { type: String, default: 'createdAt' },
        sortOrder: { type: Number, default: -1 },
        rowsPerPageOptions: { type: Array, default: () => [10, 25, 50, 100] },
        // Task id whose result download is currently in flight: its Result button is
        // disabled + spinning to prevent repeated clicks overloading the server.
        downloadingTaskId: { type: String, default: null },
        // Ids of the tasks a cancel or a retry is running on: those rows' Cancel and Retry are disabled
        busyTaskIds: { type: Array, default: () => [] },
        // Current page offset (0-based), controlled by parent for client-side pagination.
        currentPageFirst: { type: Number, default: 0 },
        // A check box on each row and in the header; the parent keeps the selected rows
        selectable: { type: Boolean, default: false },
        selection: { type: Array, default: () => [] },
        // A click on a row, or on the name of its tool, emits `row-click` with its task
        rowClickable: { type: Boolean, default: false }
    },

    emits: ['view-log', 'download-result', 'cancel', 'retry', 'delete', 'page', 'sort', 'clear-filters', 'update:selection', 'row-click'],

    setup() {
        // Secondary columns leave a narrow table; below `sm` every row is a stacked card with all of them,
        // and the hidden header's sortable cells leave the tab order
        return { ...useTaskFormatting(), childBuildsText, queuedDetail, datasetLocation, stackedColumn, sortableHeaderPt, STACKED_TABLE_CLASS, stacked: useStackedLayout() };
    },
    data() {
        return {
            skeletonRows: Array.from({ length: 8 }, (_, i) => ({ id: i }))
        };
    },

    computed: {
        /** Slice tasks array for client-side pagination. Lazy mode returns full array. */
        slicedTasks() {
            if (this.lazy) return this.tasks;
            return this.tasks.slice(this.currentPageFirst, this.currentPageFirst + this.rows);
        }
    },

    methods: {
        /**
         * What the Progress column renders for a row: 'waiting', 'failed', 'cancelled', 'node', 'bar' or 'none'.
         * A build that succeeded without building, its entry waiting for files, shows
         * what it waits for. A failed task shows a red Failed tag and why it failed (the
         * task's error), never a bar. A task a user cancelled says so, with the percent it
         * had reached. A task a processing node keeps queued says so.
         * Only Processing and Succeeded (100%) render a bar. A task that has not started (Created, Waiting, Enqueued, Scheduled,
         * Reused, Awaiting) shows its state's label, 'queued'; a Deleted task nobody cancelled shows a muted
         * placeholder.
         */
        progressKind(task) {
            if (isWaitingForFiles(task)) return 'waiting';
            if (task.state === 'Failed') return 'failed';
            if (isCancelled(task)) return 'cancelled';
            if (isWaitingForNode(task)) return 'node';
            if (task.state === 'Succeeded') return 'done';
            if (task.state === 'Processing') return 'bar';
            if (isActiveState(task.state)) return 'queued';
            return 'none';
        },

        /** "Cancelled at 42 %", or "Cancelled" for a task that had reported no progress. */
        cancelledText(task) {
            return task.progressPercent != null ? `Cancelled at ${task.progressPercent} %` : 'Cancelled';
        },

        /** Whether the server offers `action` on the row. */
        offers(task, action) {
            return offersAction(task, action);
        },

        /** Whether a cancel or a retry of the row's task is running. */
        isBusy(task) {
            return this.busyTaskIds.includes(task.taskId);
        },

        openLabel(task) {
            const target = this.taskTarget(task);
            return `Open the ${this.toolTitle(task.toolId, this.tools)} job${target ? ` on ${target}` : ''}`;
        },

        onRowClick({ originalEvent, data }) {
            // The space around a check box and around the buttons of a row is theirs
            if (this.rowClickable && !originalEvent?.target?.closest?.('.col-select, .col-actions')) this.$emit('row-click', data);
        },

        /** The target of a row: the tool's label as it is, else the shortened path. */
        targetText(task) {
            return task.targetLabel || this.formatPath(task.path);
        },

        /**
         * Why a failed task failed: the server's message (scrubbed of server paths). A task that
         * failed before the server recorded messages has only its exception type.
         */
        failureText(task) {
            return task.error || task.errorType || 'The task failed';
        },

        /** Bar fill: the percent a running task reported. */
        progressValue(task) {
            return task.progressPercent || 0;
        },

        /** The bar of a running task is determinate only with a real percent. */
        barMode(task) {
            return task.progressPercent > 0 ? 'determinate' : 'indeterminate';
        },

        /**
         * Format a file path for display: truncate long paths with ... and insert
         * zero-width spaces after slashes so line breaks only occur at "/" boundaries.
         */
        formatPath(path) {
            if (!path) return '';
            const parts = path.split('/');
            if (parts.length <= 4) {
                return parts.join('/\u200B');
            }
            // Keep last 3 segments, truncate the rest with ...
            const kept = parts.slice(-3);
            return '.../' + kept.join('/\u200B');
        },

        /** A whole path, or a message that holds one, which may break after a slash */
        fullPath(path) {
            return path ? path.split('/').join('/\u200B') : '';
        },

        /** The whole target of a row (the card of a phone): the tool's label, else the whole path. */
        fullTargetText(task) {
            return task.targetLabel || this.fullPath(task.path);
        },

        /** A click on a sortable header of a lazy table: the parent asks the server in that order */
        onSort(event) {
            if (this.lazy) {
                this.$emit('sort', { field: event.sortField, order: event.sortOrder });
            }
        },

        onPage(event) {
            // Only the admin (lazy) dashboard needs server-side paging.
            if (this.lazy) {
                this.$emit('page', { skip: event.first, take: event.rows });
            }
        }
    }
};
</script>

<style scoped lang="scss">
/* The table takes the whole width of its page */
.tasks-table {
    width: 100%;
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 0;
}

.tasks-table :deep(.p-datatable) {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
}

/* Every column but Tool and Progress has the width of its content (col-fit); Progress has the width of a bar
   (--tasks-progress-width) and Tool the rest. A tool, a path, a dataset or an owner too long for its column is cut
   with an ellipsis, so a cell never grows the table past its page */
.tasks-table :deep(.p-datatable-table) {
    table-layout: auto;
}

/* The widths come from the room the other columns leave (state, dates, buttons, the shortest bar and the shortest
   tool: --tasks-other-width): the bar takes a share of it up to 20rem, and Dataset and Owner theirs up to 16rem */
.tasks-table {
    --tasks-other-width: 58rem;
    --tasks-name-share: 0;
    --tasks-text-room: calc(100cqi - var(--tasks-other-width));
    --tasks-progress-width: clamp(5rem, 5rem + var(--tasks-text-room) * 0.3, 20rem);
    --tasks-name-max: clamp(5rem, var(--tasks-text-room) * var(--tasks-name-share), 16rem);
}

/* Owner joins the table at xl: until then Dataset is the only other text column, and Duration and Created
   join it at lg */
.tasks-table.with-names {
    --tasks-name-share: 0.2;
}

@media only screen and (max-width: 1199.98px) {
    .tasks-table {
        --tasks-other-width: 56rem;
    }

    .tasks-table.with-names {
        --tasks-name-share: 0.3;
    }
}

@media only screen and (max-width: 991.98px) {
    .tasks-table {
        --tasks-other-width: 38rem;
    }
}

.tool-cell {
    overflow: hidden;
    text-overflow: ellipsis;
}

.rows-clickable :deep(tbody > tr) {
    cursor: pointer;
}

/* In a table (not a phone card) the text columns stop at their widths, on one line, and Progress has the width of
   its bar whatever its content */
@media only screen and (min-width: 576px) {
    .tasks-table :deep(td.col-tool > .tool-cell) {
        contain: inline-size;
        min-width: 6rem;
        white-space: nowrap;
    }

    .dataset-cell,
    .owner-cell {
        max-width: var(--tasks-name-max);
    }

    .tasks-table :deep(.col-progress) {
        width: var(--tasks-progress-width);
    }

    .tasks-table :deep(td.col-progress > *) {
        contain: inline-size;
    }
}

/* The buttons of a row stay on one line */
.task-actions {
    display: flex;
    flex-wrap: nowrap;
    gap: var(--ddb-spacing-xs);
}

.tasks-table :deep(.p-datatable-table-container) {
    flex: 1;
    min-height: 0;
}

.tasks-table :deep(.p-paginator) {
    flex-wrap: wrap;
}

/* A page size select of the parent follows the page links */
.tasks-table :deep(.p-paginator-content-end) {
    margin-inline-start: 0;
}

.muted {
    color: var(--ddb-text-muted);
}

.error-text {
    color: var(--ddb-danger);
}

.task-failed {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ddb-spacing-xs);
    min-width: 0;
}

.task-failed .error-text {
    max-width: 100%;
    overflow-wrap: anywhere;
}

/* A phase message can hold a path: it wraps in the column, whose width does not follow its content */
.task-progress > small,
.task-cancelled > small,
.task-queued > small {
    max-width: 100%;
    overflow-wrap: anywhere;
}

/* The bar fills its column */
.task-progress {
    min-width: 0;
}

.task-bar {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
}

.task-bar :deep(.p-progressbar) {
    flex: 1;
    min-width: 0;
}

/* Its own text, so that 5 % is whole whatever the width of the bar */
.task-percent {
    flex: none;
    min-width: 2.5rem;
    text-align: end;
    font-variant-numeric: tabular-nums;
    font-size: 0.85rem;
}

.child-builds,
.node-label {
    display: block;
    color: var(--ddb-text-muted);
    overflow-wrap: anywhere;
}

.task-cancelled,
.task-queued {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ddb-spacing-xs);
    min-width: 0;
}

.waiting-for-files {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ddb-spacing-xs);
    min-width: 0;
}

.missing-files {
    max-width: 100%;
    color: var(--ddb-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.path-full {
    display: none;
    color: var(--ddb-text-muted);
    overflow-wrap: anywhere;
}

.path-details {
    display: block;
    color: var(--ddb-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.dataset-cell,
.owner-cell {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.paginator-wrapper {
    flex-shrink: 0;
    position: sticky;
    bottom: 0;
    z-index: 10;
    background: var(--p-content-background);
    border-top: 1px solid var(--p-content-border-color);
    padding: var(--ddb-spacing-xs) 0;
}

/* A phone card: the whole path, wrapped, in place of the cut one; its buttons take their own width */
@media only screen and (max-width: 575.98px) {
    .path-details {
        display: none;
    }

    .path-full {
        display: block;
    }

    .tasks-table :deep(.p-datatable-table .p-button) {
        flex: 0 0 auto;
    }
}

.duration {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.duration.running {
    color: var(--ddb-warning-text);
}
</style>
