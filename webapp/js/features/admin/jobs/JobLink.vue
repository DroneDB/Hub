<template>
    <!-- The dataset in a new tab: the console keeps its place -->
    <RouterLink v-if="link.kind === 'dataset'" :to="datasetLocation(dataset)" target="_blank" rel="noopener"
                :aria-label="`${label} (opens in a new tab)`">{{ label }}</RouterLink>
    <!-- The entry in this tab, where the dataset page can select it -->
    <RouterLink v-else-if="link.kind === 'entry'" :to="entryLocation">{{ label }}</RouterLink>
    <a v-else :href="tabHref(target.tab, target.query)" @click.exact.prevent="go">{{ label }}</a>
</template>

<script setup>
/**
 * JobLink - where a value of a job leads: its dataset, its entry, the tasks of its user (the Tasks tab) or its recurring
 * job (the Recurring tab). `leave` comes before a move to another tab.
 */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { datasetLocation, normalizeFolder } from '@/libs/dataset/datasetLinks';
import pathutils from '@/libs/ddb/pathutils';
import { useJobsConsole } from '@/libs/jobs/context';

defineOptions({ name: 'JobLink' });
const props = defineProps({
    link: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobLink>} */ (Object), required: true },
    label: { type: String, required: true }
});
const emit = defineEmits(['leave']);

const { goToTab, tabHref } = useJobsConsole();

const dataset = computed(() => ({ org: props.link.orgSlug, ds: props.link.dsSlug }));
const entryLocation = computed(() => datasetLocation(dataset.value, {
    folder: normalizeFolder(pathutils.getParentFolder(props.link.path ?? '')),
    reveal: props.link.path
}));
const target = computed(() => (props.link.kind === 'user'
    ? { tab: /** @type {const} */ ('tasks'), query: { userId: props.link.userId ?? null } }
    : { tab: /** @type {const} */ ('recurring'), query: {} }));

function go() {
    emit('leave');
    goToTab(target.value.tab, target.value.query);
}
</script>
