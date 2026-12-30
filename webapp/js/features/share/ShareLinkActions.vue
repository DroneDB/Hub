<template>
    <div class="share-link-choices">
        <p class="intro">This dataset is Private. A share link opens it for your client, without an account.</p>

        <section :aria-labelledby="headingId">
            <div class="heading-row">
                <h3 :id="headingId" class="heading">Active share links</h3>
                <ManageLinksButton :dataset="dataset" :item="item" @closed="load" />
            </div>
            <LoadingSpinner v-if="loading && !links" />
            <MessageBox v-else-if="error" severity="error">
                {{ error }}
                <div class="mt-2"><Button severity="secondary" size="small" icon="fa-solid fa-rotate-right" label="Try again" @click="load" /></div>
            </MessageBox>
            <p v-else-if="!active.length" class="none">No active share links.</p>
            <ul v-else class="active-links">
                <li v-for="link in active" :key="link.id" data-testid="share-active-link">
                    <span class="link-label" :title="linkLabel(link)">{{ linkLabel(link) }}</span>
                    <Button severity="secondary" size="small" icon="fa-regular fa-copy" label="Copy" :aria-label="`Copy the link ${linkLabel(link)}`"
                            @click="copy(link)" />
                </li>
            </ul>
        </section>

        <div>
            <Button icon="fa-solid fa-plus" label="Create a share link" data-testid="share-link-create" @click="create" />
        </div>

        <MakeUnlistedPrompt severity="secondary" @make-unlisted="emit('makeUnlisted')">
            Or make the dataset Unlisted: anyone who has its address can then open it, with no password and no end date.
        </MakeUnlistedPrompt>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * ShareLinkActions - what the Share window offers to an editor of a Private dataset to send an item: the active share
 * links, each copied with the address of the item, a new link, and making the dataset Unlisted.
 */
import { computed, onMounted, useId } from 'vue';
import Button from 'primevue/button';
import DialogHost from '@/components/DialogHost.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import MakeUnlistedPrompt from '@/features/dataset/MakeUnlistedPrompt.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useNotify } from '@/composables/useNotify';
import { activeLinks, linkLabel } from '@/libs/shareLinks/linkForm';
import { copyShareLink, useShareLinks } from './useShareLinks';
import ManageLinksButton from './ManageLinksButton.vue';
import { ShareLinkForm } from './windows';

defineOptions({ name: 'ShareLinkActions' });

const props = defineProps({
    /** The ddb dataset */
    dataset: { type: Object, required: true },
    /** What the Share window was opened for: the addresses that are copied open it (libs/shareLinks/shareItems) */
    item: { type: /** @type {import('vue').PropType<import('@/libs/shareLinks/shareItems').ShareItem>} */ (Object), required: true }
});
const emit = defineEmits(['makeUnlisted']);

const headingId = useId();
const dialogs = useDialogs();
const notify = useNotify();
const { links, error, loading, load } = useShareLinks(props.dataset);
const active = computed(() => activeLinks(links.value ?? []));

const copy = link => copyShareLink(link, props.item, props.dataset, notify);

/** The window over this one adds a link: they are read again when it closes. */
async function create() {
    await dialogs.open(ShareLinkForm, { dataset: props.dataset, item: props.item });
    await load();
}

onMounted(load);
</script>

<style scoped>
.share-link-choices {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.intro,
.none {
    margin: 0;
}

.none {
    color: var(--ddb-text-secondary);
}

.heading-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
}

.heading {
    margin: 0;
    font-size: var(--ddb-font-size-base, 1rem);
    font-weight: 600;
}

.active-links {
    max-height: 16rem;
    margin: var(--ddb-spacing-xs) 0 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
}

.active-links li {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) 0;
}

.link-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
}
</style>
