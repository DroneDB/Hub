<template>
    <SidebarGroup v-model:current="current" label="Reports" aria-label="Reports" :icon="REPORTS_ICON" item-key="key" :items="rows" :menu="menu" :info="info"
                  :item-icon="r => r.unreadable ? 'fa-solid fa-triangle-exclamation' : REPORT_ICON"
                  :item-title="r => r.unreadable ? `${r.name} cannot be read: ${r.error}` : `${r.name} (double-click to open)`" :action-label="mayEdit ? 'New report' : ''"
                  @open="open" @action="emit('new')" />
</template>

<script setup>
/**
 * ReportsList - the dataset's reports under the folder tree, next to the saved views. They are not dataset files: a
 * report opens (double click, Enter, Open) in a new tab, whoever can read the dataset can share it and copy its link, and writers
 * edit, duplicate and delete it, and make a new one (the page does: `new`, `share`, `edit`, `duplicate`, `delete` events). A stored report that cannot be
 * read is listed as unreadable, and a writer can delete it. Names are shown as text, whatever they contain. The (i) button of the heading explains reports.
 */
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { REPORT_ICON, REPORTS_ICON } from '@/libs/glyphs';
import { REPORTS_INFO, SHARED_REPORTS_INFO, GROUP_ACTION_ICONS as ICONS } from '@/libs/datasetGroupInfo';
import SidebarGroup from './SidebarGroup.vue';
import { reportUrl, absoluteUrl, openInNewTab } from '@/libs/views/viewLinks';
import { returnFolderOf } from '@/libs/dataset/datasetLinks';
import { can } from '@/libs/datasetPermissions';
import { copyLinkWithNotice } from '@/composables/useCopyText';
import { useNotify } from '@/composables/useNotify';
import { useDatasetSessionStore } from '@/stores/datasetSession';

const props = defineProps({
    // The reports (libs/reports/reportStore listReports: { id, uid, name, data }), sorted by name
    reports: { type: Array, required: true },
    // The stored items that cannot be shown as a report: { id, uid, name, error }
    unreadable: { type: Array, default: () => [] },
    dataset: { type: Object, required: true },
    // The dataset's permissions: reports are kept in its meta, so making, editing and deleting them is an edit (none grants nothing)
    permissions: { type: Object, default: null }
});
const emit = defineEmits(['new', 'share', 'edit', 'duplicate', 'delete']);
const notify = useNotify();
const session = useDatasetSessionStore();
const info = computed(() => (session.sharedLink ? SHARED_REPORTS_INFO : REPORTS_INFO));
const route = useRoute();

// The rows: the reports, then the unreadable ones (each named by what is known of it)
const rows = computed(() => [
    ...props.reports.map(r => ({ ...r, key: r.uid })),
    ...props.unreadable.map(u => ({ ...u, name: u.name || 'Report that cannot be read', key: `unreadable-${u.id}`, unreadable: true }))
]);

// The report the menu acts on
const current = ref(null);

// A report opens with the folder on show as its way back (the new tab has no previous page); the link to copy has none
const open = r => { if (!r.unreadable) openInNewTab(reportUrl(props.dataset, r.uid, { from: returnFolderOf(route) })); };
const has = () => !!current.value && !current.value.unreadable;
const mayEdit = computed(() => can('entry.edit', props.permissions));
const writable = () => !!current.value && mayEdit.value;
// A report of a later version is not edited or copied here: what this version does not know of it would be lost
const editable = () => writable() && has() && !current.value.newerVersion;

const copyLink = r => copyLinkWithNotice(absoluteUrl(reportUrl(props.dataset, r.uid), props.dataset), notify, r.name);

// Who came by a share link shares nothing and gives no link to a page of the dataset
const copiable = () => has() && !session.sharedLink;

const menu = [
    { label: 'Open', icon: ICONS.open, isVisible: has, click: () => open(current.value) },
    { label: 'Share', icon: ICONS.share, isVisible: copiable, click: () => emit('share', current.value) },
    { label: 'Copy Link', icon: ICONS.copyLink, isVisible: copiable, click: () => copyLink(current.value) },
    { type: 'separator', isVisible: writable },
    { label: 'Edit', icon: ICONS.edit, isVisible: editable, click: () => emit('edit', current.value) },
    { label: 'Duplicate', icon: ICONS.duplicate, isVisible: editable, click: () => emit('duplicate', current.value) },
    { label: 'Delete', icon: ICONS.delete, isVisible: writable, click: () => emit('delete', current.value) }
];
</script>
