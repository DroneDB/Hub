// @ts-check
/**
 * The notice of a viewer that shows one block of a model exported in blocks (DJI Terra): it says that the model is one
 * of the blocks of its folder and opens the whole model in the 3D viewer (libs/modelSet.js). Someone who opens a
 * block first finds the complete model this way. The notice is a hint: when the folder cannot be read the viewer shows
 * the block without it.
 *
 *   const { notice } = useBlockNotice({ dataset, entry });   // the props of ViewerNotice, or null
 */
import { inject, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ddb from 'ddb';
import { modelSetOfBlock, modelSetUrl, OPEN_MODEL_SET } from '@/libs/modelSet';

const { pathutils } = ddb;

/**
 * @param {object} options
 * @param {import('vue').Ref<any>} options.dataset  the dataset of the viewer (useViewerEntry)
 * @param {import('vue').Ref<any>} options.entry    the entry shown (useViewerEntry)
 */
export function useBlockNotice({ dataset, entry }) {
    const router = useRouter();
    // From a viewer opened as Viewer only, the 3D viewer opens as Viewer only too
    const embed = inject('embed', false);
    /** @type {import('vue').Ref<import('@/components/viewerNotice').ViewerNoticeProps | null>} */
    const notice = ref(null);
    // The answer of the last entry asked about: an older one that arrives later is dropped
    let asked = 0;

    watch(() => [dataset.value, entry.value], async ([ds, block]) => {
        const ask = ++asked;
        notice.value = null;
        if (!ds || !block?.path || block.type !== ddb.entry.type.MODEL) return;
        const path = block.path;
        let set;
        try {
            set = await modelSetOfBlock(ds, block);
        } catch {
            return;
        }
        if (!set || ask !== asked) return;
        const name = pathutils.dropExtension(pathutils.basename(path));
        const folder = set.folder ? pathutils.basename(set.folder) : 'this dataset';
        const to = modelSetUrl(ds, set.folder, { viewerOnly: !!embed });
        notice.value = {
            severity: 'info',
            text: `${name} is one of the ${set.blocks.length} blocks of ${folder}.`,
            action: { label: OPEN_MODEL_SET.label, run: () => router.push(to) },
            dismiss: () => { notice.value = null; }
        };
    }, { immediate: true });

    return { notice };
}
