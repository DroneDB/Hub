// @ts-check
/**
 * useShareLinks - the share links of a dataset as a window reads them: the links (null until they are read), whether a
 * read runs, and why the last one failed. `load` reads them again; the list on show stays until the answer comes.
 */
import { ref, shallowRef } from 'vue';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { copyLinkWithNotice } from '@/composables/useCopyText';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { linkLabel } from '@/libs/shareLinks/linkForm';
import { shareAddressOf } from '@/libs/shareLinks/shareItems';

/**
 * Copies the address of a link, for the item when there is one, and says so.
 * @param {import('@/libs/shareLinks/linkForm').ShareLink} link
 * @param {import('@/libs/shareLinks/shareItems').ShareItem | null} item
 * @param {any} dataset  the ddb dataset of the link
 * @param {{ success: Function, error: Function }} notify
 */
export const copyShareLink = (link, item, dataset, notify) => copyLinkWithNotice(shareAddressOf(link.token, item, dataset), notify, linkLabel(link));

/** @param {any} dataset  the ddb dataset */
export function useShareLinks(dataset) {
    /** @type {import('vue').ShallowRef<import('@/libs/shareLinks/linkForm').ShareLink[] | null>} */
    const links = shallowRef(null);
    const error = ref('');
    const loading = ref(false);
    const latest = useLatestOnly();

    async function load() {
        const current = latest();
        loading.value = true;
        error.value = '';
        try {
            const list = await dataset.getShareLinks();
            if (current()) links.value = list;
        } catch (e) {
            if (current()) error.value = formMessageOf(e, 'The share links cannot be read');
        } finally {
            if (current()) loading.value = false;
        }
    }

    return { links, error, loading, load };
}
