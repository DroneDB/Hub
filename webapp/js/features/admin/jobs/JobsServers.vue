<template>
    <div class="jobs-servers">
        <LoadingSpinner v-if="!snapshot" />
        <template v-else>
            <Message :model-value="info.error.value" severity="error" no-dismiss />
            <EmptyState v-if="!cards.length" title="No job server is running" />
            <ServerHost v-for="card in cards" :key="card.machine" :card="card" :snapshot="snapshot" :tool-title="toolTitle" />

            <JobsCard title="Processing nodes (NodeODX)" :loading="!info.data.value && !info.error.value">
                <template v-if="info.data.value">
                    <EmptyState v-if="!info.data.value.nodes.length" title="No processing node" />
                    <table v-else class="ui table stacked-table nodes">
                        <thead>
                            <tr>
                                <th class="stack-col">Node</th>
                                <th class="stack-col stack-col-md">Source</th>
                                <th class="stack-col">Status</th>
                                <th class="stack-col stack-col-lg">Queue on the node</th>
                                <th class="stack-col">Running</th>
                                <th class="stack-col">Waiting for it</th>
                                <th class="stack-col stack-col-lg">Version</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="node in info.data.value.nodes" :key="node.id" :data-node="node.id">
                                <td v-bind="stackedCell()"><strong>{{ node.title || node.id }}</strong></td>
                                <td v-bind="stackedCell('Source', 'md')">{{ node.source }}</td>
                                <td v-bind="stackedCell('Status')">
                                    <span>
                                        <Tag v-if="node.reachable === true" severity="success" value="Online" />
                                        <template v-else-if="node.reachable === false">
                                            <Tag severity="danger" value="No answer" />
                                            <span v-if="node.error" class="cell-note">{{ node.error }}</span>
                                        </template>
                                        <span v-else class="text-muted">Not checked</span>
                                    </span>
                                </td>
                                <td v-bind="stackedCell('Queue', 'lg')">{{ formatNumber(node.taskQueueCount, 0) }}</td>
                                <td v-bind="stackedCell('Running')">{{ formatNumber(node.running, 0) }}</td>
                                <td v-bind="stackedCell('Waiting')">
                                    <RouterLink v-if="node.waiting" :to="jobsTabUrl('tasks', { nodeId: node.id, waiting: 'node' })">
                                        {{ formatNumber(node.waiting, 0) }}
                                    </RouterLink>
                                    <span v-else>0</span>
                                </td>
                                <td v-bind="stackedCell('Version', 'lg')">{{ node.version || EMPTY_CELL }}</td>
                            </tr>
                        </tbody>
                    </table>
                </template>
            </JobsCard>
        </template>
    </div>
</template>

<script setup>
/** JobsServers - The machines that run jobs and the processing nodes. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import Tag from 'primevue/tag';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Message from '@/components/HubMessage.vue';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import reg from '@/libs/api/sharedRegistry';
import { EMPTY_CELL, formatNumber } from '@/libs/format';
import { machineCards } from '@/libs/jobs/hosts';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { jobsTabUrl } from '@/libs/jobs/tabs';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import { stackedCell } from '@/libs/responsiveColumns';
import JobsCard from './JobsCard.vue';
import ServerHost from './ServerHost.vue';

defineOptions({ name: 'JobsServers' });
const props = defineProps(jobsTabProps);

const { toolTitle } = useTaskFormatting();
const info = useJobsRead(props, 'the hosts and processing nodes', () => reg.admin.jobsServers(), 60000);

const cards = computed(() => machineCards(props.snapshot?.servers ?? [], info.data.value));
</script>
