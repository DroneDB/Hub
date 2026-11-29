<template>
    <SidebarGroup v-model:current="current" class="saved-views" label="Views" aria-label="Saved views" :icon="VIEWS_ICON" :items="views" :menu="menu" :info="SAVED_VIEWS_INFO"
                  :empty-text="canWrite ? EMPTY_TEXT : ''"
                  :item-icon="() => SAVED_VIEW_ICON" :item-title="v => `${v.name} (double-click to open)`" @open="open" />
</template>

<script setup>
/**
 * SavedViews - the dataset's saved map views under the folder tree; a writer sees the group with none, and how to make one. They are not dataset
 * files: they open in the map (double click, Enter, Open) in a new tab and none of the file
 * operations apply to them; writers rename and delete them (the page does, `rename` /
 * `delete` events). Names are shown as text, whatever they contain. The (i) button of the heading explains views.
 */
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import { VIEWS_ICON } from '@/libs/glyphs';
import { SAVED_VIEWS_INFO, SAVED_VIEW_ICON, GROUP_ACTION_ICONS as ICONS } from '@/libs/datasetGroupInfo';
import SidebarGroup from './SidebarGroup.vue';
import { savedViewUrl, absoluteUrl, openInNewTab } from '@/libs/views/viewLinks';
import { returnFolderOf } from '@/libs/dataset/datasetLinks';
import { copyLinkWithNotice } from '@/composables/useCopyText';
import { useNotify } from '@/composables/useNotify';

const props = defineProps({
    // [{ uid, name }] (libs/views/viewStore listViews), sorted by name
    views: { type: Array, required: true },
    dataset: { type: Object, required: true },
    canWrite: { type: Boolean, default: false }
});
const emit = defineEmits(['rename', 'delete']);

// How a view is made, for a writer of a dataset that has none
const EMPTY_TEXT = 'No saved views yet. Open a file on the map and use Save view, or use Save as view on the Map tab. A new report can save one too.';
const notify = useNotify();
const route = useRoute();

// The view the menu acts on
const current = ref(null);

// A view opens with the folder on show as its way back (the new tab has no previous page); the link to copy has none
const open = v => openInNewTab(savedViewUrl(props.dataset, v.uid, { from: returnFolderOf(route) }));
const has = () => !!current.value;

const copyLink = v => copyLinkWithNotice(absoluteUrl(savedViewUrl(props.dataset, v.uid)), notify, v.name);

const menu = [
    { label: 'Open', icon: ICONS.open, isVisible: has, click: () => open(current.value) },
    { label: 'Copy Link', icon: ICONS.copyLink, isVisible: has, click: () => copyLink(current.value) },
    { type: 'separator', isVisible: () => has() && props.canWrite },
    { label: 'Rename', icon: ICONS.rename, isVisible: () => has() && props.canWrite, click: () => emit('rename', current.value) },
    { label: 'Delete', icon: ICONS.delete, isVisible: () => has() && props.canWrite, click: () => emit('delete', current.value) }
];
</script>
