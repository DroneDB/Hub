<template>
    <div class="jobs-page page-scroll">
        <div class="top-banner d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div class="d-flex flex-wrap align-items-center gap-3">
                <h1>Jobs</h1>
                <span class="jobs-status" :data-status="status">
                    <span class="status-dot" :class="indicator.dot" aria-hidden="true" />{{ indicator.text }}
                </span>
            </div>
            <div class="d-flex flex-wrap gap-2">
                <Button severity="secondary" icon="fa-solid fa-arrows-rotate" label="Refresh" class="jobs-refresh" @click="refresh" />
                <Button severity="secondary" outlined :icon="paused ? 'fa-solid fa-play' : 'fa-solid fa-pause'"
                        :label="paused ? 'Resume updates' : 'Pause updates'" class="jobs-pause" @click="setPaused(!paused)" />
                <Button as="a" severity="secondary" icon="fa-solid fa-fire" label="Hangfire" class="open-hangfire" href="/hangfire"
                        target="_blank" rel="noopener" aria-label="Hangfire (opens in a new tab)" />
            </div>
        </div>

        <Tabs :value="tab" class="jobs-tabs" @update:value="id => goToTab(id)">
            <TabList>
                <Tab v-for="t in JOB_TABS" :key="t.id" :value="t.id" class="jobs-tab"
                     :pt="{ root: { id: `jobs-tab-${t.id}`, 'aria-controls': 'jobs-panel' } }">
                    <i :class="t.icon" aria-hidden="true" /><span>{{ t.label }}</span>
                    <Tag v-if="badges[t.id]" :severity="badges[t.id].severity" :value="badges[t.id].value" :title="badges[t.id].title"
                         :data-badge="t.id" rounded />
                    <span v-if="badges[t.id]?.title" class="visually-hidden">{{ badges[t.id].title }}</span>
                </Tab>
            </TabList>
        </Tabs>

        <!-- The task list fills the height that is left; the other tabs are as long as their content, and the page scrolls -->
        <div id="jobs-panel" class="jobs-panel" :class="{ 'is-fill': tab === 'tasks' }" role="tabpanel" :aria-labelledby="`jobs-tab-${tab}`">
            <MessageBox v-if="unreadable" severity="error" class="overview-error mb-3">
                Cannot read the state of the jobs: {{ streamError }}. The page tries again by itself.
            </MessageBox>
            <component :is="VIEWS[tab]" v-if="!unreadable || !SNAPSHOT_TABS.includes(tab)" :key="`${tab}:${visit}`" :snapshot="snapshot" :paused="paused" :refresh-signal="refreshSignal" />
        </div>

        <!-- It goes away once its closing has ended: PrimeVue removes the listener of its drawer from the document only then -->
        <JobDrawer v-if="openJobId" v-model:visible="drawerShown" :job-id="openJobId" :snapshot="snapshot" :paused="paused"
                   :refresh-signal="refreshSignal" @after-hide="removeDrawer" />
    </div>
</template>

<script>
import { lazyComponent } from '@/libs/lazyComponent';

const tabView = loader => lazyComponent(loader, { showLoader: false });

const VIEWS = {
    overview: tabView(() => import(/* webpackChunkName: "admin" */ './JobsOverview.vue')),
    queues: tabView(() => import(/* webpackChunkName: "admin" */ './JobsQueues.vue')),
    tasks: tabView(() => import(/* webpackChunkName: "admin" */ './JobsTasks.vue')),
    failures: tabView(() => import(/* webpackChunkName: "admin" */ './JobsFailures.vue')),
    recurring: tabView(() => import(/* webpackChunkName: "admin" */ './JobsRecurring.vue')),
    servers: tabView(() => import(/* webpackChunkName: "admin" */ './JobsServers.vue')),
    storage: tabView(() => import(/* webpackChunkName: "admin" */ './JobsStorage.vue'))
};
/** The tabs that show nothing without a snapshot */
const SNAPSHOT_TABS = ['overview', 'queues', 'servers'];
const JobDrawer = tabView(() => import(/* webpackChunkName: "admin" */ './JobDrawer.vue'));
</script>

<script setup>
/**
 * JobsPage - the Jobs console of an administrator (/admin/jobs/:tab?): the header, the tabs and the one live stream they
 * all share.
 *
 * What a tab gets:
 * - props (libs/jobs/tabProps.js): `snapshot` (null until the first one, frozen while paused), `paused`, and
 *   `refreshSignal`, which changes at each refresh (the button, or an action in the drawer of a job);
 * - by injection (useJobsConsole, libs/jobs/context.js), at any depth: `openJob(jobId)`, `goToTab(tab, query)`,
 *   `tabHref(tab, query)` and `refresh()`.
 * A tab reads what the snapshot does not hold with useJobsPoll. It has its component only while it is open, and reads its
 * filters from the address when it is made.
 *
 * A tab is changed by a navigation of the router, which keeps this page (`meta.onePage`, App.vue), so Back and Forward
 * step between tabs while the stream and the pause last. The filters a tab writes in the address are no navigation: the
 * router's route does not have them, so read them from the address bar (libs/routeQuery.js currentLocation).
 */
import { computed, provide, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Tab from 'primevue/tab';
import Tabs from 'primevue/tabs';
import Tag from 'primevue/tag';
import TabList from '@/components/HubTabList.js';
import MessageBox from '@/components/MessageBox.vue';
import { useJobsStream } from '@/composables/useJobsStream';
import { useNow } from '@/composables/useTimers';
import { deniedLocation } from '@/libs/authRoutes';
import { formatTimeAgo } from '@/libs/format';
import { JOBS_CONSOLE } from '@/libs/jobs/context';
import { JOB_TABS, jobsTabOf, jobsTabUrl } from '@/libs/jobs/tabs';
import { currentPath } from '@/libs/routeQuery';

defineOptions({ name: 'JobsPage' });

/** The indicator of each status of the stream: a green dot follows the server, a yellow one is behind, a grey one waits */
const INDICATORS = {
    live: { label: 'Live', dot: 'is-live' },
    stale: { label: 'Not live', dot: 'is-behind' },
    offline: { label: 'Reconnecting', dot: 'is-behind' },
    connecting: { label: 'Connecting', dot: '' },
    paused: { label: 'Paused', dot: '' }
};

const router = useRouter();
const tab = ref(jobsTabOf(useRoute().params.tab));
/** Each navigation to a tab makes its component again, which reads the address anew */
const visit = ref(0);
/** The job of the drawer, until the drawer has closed */
const openJobId = ref(/** @type {string|null} */ (null));
const drawerShown = ref(false);
const refreshSignal = ref(0);

const stream = useJobsStream();
const { snapshot, updatedAt, status, error: streamError, paused, setPaused } = stream;
const unreadable = computed(() => !snapshot.value && !!streamError.value);
const now = useNow();

/** @type {import('@/libs/jobs/context').JobsConsole['goToTab']} */
function goToTab(target, query = {}) {
    const to = router.resolve(jobsTabUrl(target, query));
    // Shown already. The router would compare with its own route, which lags behind the filters written in the address
    if (to.fullPath === router.resolve(currentPath()).fullPath) return;
    router.push({ path: to.path, query: to.query, force: true }).catch(() => { });
}

// The router's route changes object at each navigation, Back and Forward among them, even between two addresses that
// read the same to it
watch(router.currentRoute, to => {
    if (to.name !== 'AdminJobs') return;
    tab.value = jobsTabOf(to.params.tab);
    visit.value++;
    drawerShown.value = false;
});

/** @type {import('@/libs/jobs/context').JobsConsole['openJob']} */
function openJob(jobId) {
    openJobId.value = jobId;
    drawerShown.value = true;
}

function removeDrawer() {
    // A job opened while the drawer was closing keeps it
    if (!drawerShown.value) openJobId.value = null;
}

provide(JOBS_CONSOLE, {
    openJob,
    goToTab,
    tabHref: (target, query) => router.resolve(jobsTabUrl(target, query)).href,
    refresh
});

function refresh() {
    refreshSignal.value++;
    stream.refresh();
}

watch(stream.forbidden, refused => {
    if (refused) router.push(deniedLocation('AdminJobs')).catch(() => { });
});

const indicator = computed(() => {
    const { label, dot } = INDICATORS[status.value];
    const at = updatedAt.value;
    // The age grows while no snapshot arrives
    return { dot, text: at && now.value ? `${label} \u00b7 updated ${formatTimeAgo(at)}` : label };
});

/** What the tabs say beside their names, from the snapshot */
const badges = computed(() => {
    /** @type {Partial<Record<import('@/libs/jobs/tabs').JobsTab, { value: string, severity: string, title?: string }>>} */
    const out = {};
    const s = snapshot.value;
    if (!s) return out;
    // runningTotal counts the system jobs too; the list of running jobs says which of them are
    const tasks = s.runningTotal - s.running.filter(job => job.kind === 'system').length;
    if (tasks > 0) out.tasks = { value: `${tasks} running`, severity: 'secondary' };
    const headroom = s.problems.filter(problem => problem.rule === 'id-headroom');
    if (headroom.length) {
        out.storage = {
            value: '!',
            severity: headroom.some(problem => problem.level === 'failure') ? 'danger' : 'warn',
            title: 'The storage is running out of ids'
        };
    }
    return out;
});
</script>

<style scoped>
/* The whole width of the screen: the task list has many columns */
.jobs-page {
    padding-block: var(--ddb-spacing-lg);
    padding-inline: var(--ddb-page-padding-x);
    display: flex;
    flex-direction: column;
}

.top-banner {
    margin-block: 0 var(--ddb-spacing-md);
}

.top-banner h1 {
    margin: 0;
}

/* Quiet, so that it is no button beside the buttons */
.jobs-status {
    display: inline-flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    border-radius: 999px;
    background: var(--ddb-bg-subtle);
    font-size: var(--ddb-font-size-ui);
}

.status-dot {
    flex: none;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 50%;
    background: var(--ddb-text-muted);
}

.status-dot.is-live {
    background: var(--ddb-success);
}

.status-dot.is-behind {
    background: var(--ddb-warning);
}

/* A link that looks like the buttons beside it */
.open-hangfire {
    text-decoration: none;
}

.jobs-tabs {
    flex: none;
    margin-bottom: var(--ddb-spacing-md);
}

.jobs-tab {
    display: inline-flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    white-space: nowrap;
}

.jobs-panel {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
}

.jobs-panel.is-fill {
    flex: 1 1 0;
    min-height: 0;
}
</style>
