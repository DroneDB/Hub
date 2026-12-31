<template>
    <Window id="shareLinks" title="Share links" modal size-class="dialog-xl" fixed-size close-button cancel-label="Close" @close="emit('close')">
        <div class="share-links">
            <MessageBox v-if="notPrivate" :id="noteId" severity="info" data-testid="share-links-not-private">
                Make the dataset Private first. Addresses of the dataset that you already sent will stop working for people who
                are not members. Share links continue to work.
            </MessageBox>
            <div>
                <Button icon="fa-solid fa-plus" label="Create a share link" data-testid="share-link-create" :disabled="isPrivate !== true"
                        :aria-describedby="notPrivate ? noteId : undefined" @click="openForm(null)" />
            </div>

            <LoadingSpinner v-if="loading && !links" />
            <MessageBox v-else-if="error" severity="error">
                {{ error }}
                <div class="mt-2"><Button severity="secondary" size="small" icon="fa-solid fa-rotate-right" label="Try again" @click="load" /></div>
            </MessageBox>
            <EmptyState v-else-if="!links?.length" title="No share links yet">
                <p>A share link lets a client open this dataset without an account.</p>
            </EmptyState>
            <ul v-else class="link-list">
                <li v-for="link in links" :key="link.id" class="link" data-testid="share-link">
                    <div class="link-head">
                        <span class="link-label">{{ linkLabel(link) }}</span>
                        <Tag rounded :severity="link.state === 'active' ? 'success' : 'secondary'" :value="link.state === 'active' ? 'Active' : 'Ended'" />
                    </div>
                    <ul class="link-facts">
                        <li>{{ link.hasPassword ? 'With a password' : 'No password' }}</li>
                        <li>{{ link.hideDownloads ? 'Download buttons hidden' : 'Download buttons shown' }}</li>
                        <li>{{ link.expiresAt ? `${link.state === 'active' ? 'Ends' : 'Ended'} ${formatDateTime(link.expiresAt)}` : 'No end date' }}</li>
                        <li>Created {{ formatDateTime(link.createdAt) }}{{ link.createdBy ? ` by ${link.createdBy}` : '' }}</li>
                    </ul>
                    <div class="link-actions">
                        <Button severity="secondary" size="small" icon="fa-regular fa-copy" label="Copy" :aria-label="`Copy the link ${linkLabel(link)}`"
                                @click="copy(link)" />
                        <Button severity="secondary" size="small" icon="fa-solid fa-pen" label="Change" :aria-label="`Change the link ${linkLabel(link)}`"
                                @click="openForm(link)" />
                        <Button severity="danger" outlined size="small" icon="fa-solid fa-trash" label="Delete"
                                :aria-label="`Delete the link ${linkLabel(link)}`" @click="remove(link)" />
                    </div>
                </li>
            </ul>
        </div>
        <DialogHost :dialogs="dialogs" />
    </Window>
</template>

<script setup>
/**
 * ShareLinksWindow - every share link of a dataset, for who may edit it: copy, change and delete each, and create one
 * while the dataset is Private (the Registry creates none for an Unlisted or Public dataset, which opens by its address).
 *
 * Opened from the visibility menu of the header, from the Settings window and from the Share window; from the last one
 * with its `item`, and then the addresses that are copied open that item.
 */
import { computed, onMounted, ref, useId } from 'vue';
import Button from 'primevue/button';
import Tag from 'primevue/tag';
import Window from '@/components/HubWindow.vue';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useNotify } from '@/composables/useNotify';
import { formatDateTime } from '@/libs/format';
import { isPrivateVisibility } from '@/libs/visibility';
import { linkLabel } from '@/libs/shareLinks/linkForm';
import { copyShareLink, useShareLinks } from './useShareLinks';
import { ShareLinkForm } from './windows';

defineOptions({ name: 'ShareLinksWindow' });

const props = defineProps({
    /** The ddb dataset */
    dataset: { type: Object, required: true },
    /** What the copied addresses open (libs/shareLinks/shareItems); null: the dataset */
    item: { type: /** @type {import('vue').PropType<import('@/libs/shareLinks/shareItems').ShareItem | null>} */ (Object), default: null }
});
const emit = defineEmits(['close']);

const noteId = useId();
const dialogs = useDialogs();
const confirm = useConfirm(dialogs);
const notify = useNotify();
const { links, error, loading, load } = useShareLinks(props.dataset);

// Null until the visibility is read
const isPrivate = ref(/** @type {boolean | null} */ (null));
const notPrivate = computed(() => isPrivate.value === false);

const copy = link => copyShareLink(link, props.item, props.dataset, notify);

/** @param {import('@/libs/shareLinks/linkForm').ShareLink | null} link  the one to change; null for a new one */
async function openForm(link) {
    await dialogs.open(ShareLinkForm, { dataset: props.dataset, item: props.item, link });
    await load();
}

/** @param {import('@/libs/shareLinks/linkForm').ShareLink} link */
async function remove(link) {
    const sure = await confirm({
        title: `Delete "${linkLabel(link)}"`,
        message: 'Delete this share link? People who use it lose access at once.',
        confirmText: 'Delete',
        danger: true
    });
    if (!sure) return;
    try {
        await props.dataset.deleteShareLink(link.id);
    } catch (/** @type {any} */ e) {
        notify.error(e.message || String(e), { summary: 'Cannot delete the link' });
    }
    await load();
}

onMounted(() => {
    load();
    // A visibility that cannot be read leaves the answer to the Registry, which refuses a link it must not create
    props.dataset.getVisibility().then(
        visibility => { isPrivate.value = isPrivateVisibility(visibility); },
        () => { isPrivate.value = true; });
});
</script>

<style scoped>
.share-links {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.link-list,
.link-facts {
    margin: 0;
    padding: 0;
    list-style: none;
}

.link {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-xs);
    padding: var(--ddb-spacing-sm) 0;
    border-top: 1px solid var(--p-content-border-color);
}

.link-head,
.link-actions,
.link-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.link-label {
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
}

.link-facts {
    column-gap: var(--ddb-spacing-md);
    row-gap: 0;
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

.link-facts li {
    overflow-wrap: anywhere;
}
</style>
