<template>
    <ul class="health-strip" aria-label="Health">
        <li v-if="healthy" class="health-line is-ok">
            <i class="fa-solid fa-circle-check" />
            <span class="health-text">{{ healthy }}</span>
        </li>
        <li v-for="(line, i) in lines" :key="i" class="health-line" :class="`is-${line.severity}`">
            <i class="fa-solid fa-triangle-exclamation" />
            <span class="visually-hidden">{{ line.severity === 'danger' ? 'Failure:' : 'Warning:' }}</span>
            <span class="health-text">{{ line.text }}</span>
            <span class="health-rule">{{ line.rule }}</span>
            <button v-if="line.target.jobId" type="button" class="btn-reset health-link" @click="openJob(line.target.jobId)">
                Open the job
            </button>
            <RouterLink v-else class="health-link" :to="jobsTabUrl(line.target.tab, line.target.query)">
                {{ tabLabel(line.target.tab) }}
            </RouterLink>
        </li>
    </ul>
</template>

<script setup>
/** HealthStrip - one line per health problem of the snapshot, with what explains it, and a line for healthy servers. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { countOf, formatDurationSeconds } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { secondsBetween } from '@/libs/jobs/jobText';
import { describeProblem } from '@/libs/jobs/problems';
import { JOB_TABS, jobsTabUrl } from '@/libs/jobs/tabs';

/** A problem of one of these rules says that the servers are not all well */
const SERVER_RULES = ['queue-without-server', 'server-heartbeat', 'host-lost'];

const props = defineProps({
    snapshot: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobsSnapshot>} */ (Object), required: true },
    toolTitle: { type: /** @type {import('vue').PropType<import('@/libs/jobs/jobText').ToolTitle>} */ (Function), required: true }
});

const { openJob } = useJobsConsole();

const tabLabel = id => JOB_TABS.find(tab => tab.id === id)?.label;

const lines = computed(() => props.snapshot.problems.map(problem =>
    describeProblem(problem, { snapshot: props.snapshot, toolTitle: props.toolTitle })));

const healthy = computed(() => {
    const { servers, problems, computedAt } = props.snapshot;
    if (!servers.length || problems.some(p => SERVER_RULES.includes(p.rule))) return '';
    const hosts = new Set(servers.map(s => s.machine)).size;
    const ages = servers.map(s => secondsBetween(s.heartbeatAt, computedAt)).filter(age => age !== null);
    const heartbeat = ages.length ? `, oldest heartbeat ${formatDurationSeconds(Math.max(...ages))} ago` : '';
    return `${countOf(servers.length, 'job server')} alive on ${countOf(hosts, 'host')}${heartbeat}. Every queue has workers.`;
});
</script>

<style scoped>
.health-strip {
    list-style: none;
    margin: 0 0 var(--ddb-spacing-lg);
    padding: 0;
    border: var(--ddb-border-width) solid var(--ddb-border-light);
    border-radius: var(--ddb-radius-md);
    overflow: hidden;
}

.health-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    background: var(--ddb-bg-surface);
}

.health-line + .health-line {
    border-top: var(--ddb-border-width) solid var(--ddb-border-light);
}

.health-line.is-ok > i {
    color: var(--ddb-success-text);
}

.health-line.is-warn {
    background: var(--ddb-warning-bg);
    color: var(--ddb-warning-text);
}

.health-line.is-danger {
    background: var(--ddb-danger-bg);
}

.health-line.is-danger > i {
    color: var(--ddb-danger);
}

.health-text {
    flex: 1 1 16rem;
    min-width: 0;
    overflow-wrap: anywhere;
}

.health-rule {
    font-size: var(--ddb-font-size-sm);
}

.health-link {
    color: var(--ddb-link-on-tint);
    font-weight: 600;
}
</style>
