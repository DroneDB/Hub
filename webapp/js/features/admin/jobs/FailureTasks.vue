<template>
    <div class="failure-tasks">
        <MessageBox v-if="error" severity="error">Cannot read the tasks: {{ error }}</MessageBox>
        <LoadingSpinner v-else-if="tasks === null" label="Loading the tasks" />
        <p v-else-if="!tasks.length" class="muted">These tasks are no longer in the history.</p>
        <ul v-else class="list-unstyled m-0">
            <li v-for="task in tasks" :key="task.taskId" class="d-flex flex-wrap align-items-center gap-2 py-1">
                <Tag :severity="stateTag(task).severity" :icon="stateTag(task).icon" :value="stateTag(task).label" />
                <RowOpenButton @click="openJob(task.taskId)">{{ taskTarget(task) || task.taskId }}</RowOpenButton>
                <span class="muted">{{ task.orgSlug }}/{{ task.dsSlug }} &middot; {{ taskTimeAgo(task.finishedAt || task.createdAt) }}</span>
            </li>
        </ul>
        <Paginator v-if="taskIds.length > PAGE_SIZE" :first="first" :rows="PAGE_SIZE" :total-records="taskIds.length"
                   @page="event => (first = event.first)" />
    </div>
</template>

<script setup>
/** FailureTasks - the tasks of one failure group, a page at a time, read by their ids. */
import { ref, watch } from 'vue';
import Paginator from 'primevue/paginator';
import Tag from 'primevue/tag';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import RowOpenButton from '@/components/RowOpenButton.vue';
import { useLatestOnly } from '@/composables/useLatestOnly';
import reg from '@/libs/api/sharedRegistry';
import { useJobsConsole } from '@/libs/jobs/context';
import { stateTag, taskTarget, taskTimeAgo } from '@/libs/tasks/taskFormat';

defineOptions({ name: 'FailureTasks' });
const props = defineProps({
    /** The ids of the group, newest first */
    taskIds: { type: /** @type {import('vue').PropType<string[]>} */ (Array), required: true }
});

const PAGE_SIZE = 10;
const { openJob } = useJobsConsole();
const first = ref(0);
const tasks = ref(/** @type {any[]|null} */ (null));
const error = ref('');
const latest = useLatestOnly();

async function load() {
    const current = latest();
    const ids = props.taskIds.slice(first.value, first.value + PAGE_SIZE);
    try {
        const answer = await reg.admin.adminTasks({ ids, take: PAGE_SIZE });
        if (!current()) return;
        tasks.value = answer.items;
        error.value = '';
    } catch (e) {
        if (current()) error.value = e.message;
    }
}

// The report was read again (a retried task left the group): the page may be past the end now
watch(() => props.taskIds, ids => {
    if (first.value >= ids.length) first.value = 0;
});
watch([() => props.taskIds, first], load, { immediate: true });
</script>

<style scoped>
.failure-tasks {
    padding-inline: var(--ddb-spacing-lg);
    overflow-wrap: anywhere;
}

.muted {
    color: var(--ddb-text-muted);
}
</style>
