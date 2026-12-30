<template>
    <Button severity="secondary" text size="small" icon="fa-solid fa-list" label="Manage links" data-testid="share-links-manage" @click="manage" />
    <DialogHost :dialogs="dialogs" />
</template>

<script setup>
/**
 * ManageLinksButton - opens every share link of the dataset (ShareLinksWindow) over the Share window, for who may edit
 * the dataset. Emits `closed` when that window closes: the links may have changed.
 */
import Button from 'primevue/button';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { ShareLinksWindow } from './windows';

defineOptions({ name: 'ManageLinksButton' });

const props = defineProps({
    /** The ddb dataset */
    dataset: { type: Object, required: true },
    /** What the copied addresses open (libs/shareLinks/shareItems) */
    item: { type: /** @type {import('vue').PropType<import('@/libs/shareLinks/shareItems').ShareItem>} */ (Object), required: true }
});
const emit = defineEmits(['closed']);

const dialogs = useDialogs();

async function manage() {
    await dialogs.open(ShareLinksWindow, { dataset: props.dataset, item: props.item });
    emit('closed');
}
</script>
