/**
 * useDeleteUnplaced - deletes the saved measurements a 3D viewer cannot show (in a coordinate system that cannot be
 * converted, or damaged) and keeps the rest: a save is refused while the file has any, and Delete saved measurements is the
 * other way out, which takes all of them. The point-cloud viewer and the 3D viewer of models share it; their notice, and
 * the menu beside Save, ask the question.
 */
import { ref } from 'vue';

/**
 * @param {object} ctx
 * @param {() => (import('@/libs/map/measurementStorage').MeasurementStorage | null)} ctx.storage  the storage the view works on now
 * @param {import('vue').Ref<boolean>} ctx.canWrite
 * @param {import('vue').Ref<boolean>} ctx.saving  the file is being written: one change at a time
 * @param {import('vue').Ref<string>} ctx.error  the viewer's one error
 * @param {() => () => boolean} ctx.goneCheck  gives what says, later, whether the view was left meanwhile
 * @param {(result: any) => void} ctx.onDeleted  the file was changed (what the storage returned)
 */
export function useDeleteUnplaced({ storage, canWrite, saving, error, goneCheck, onDeleted }) {
    const unplacedCount = ref(0);
    const deleteUnplacedDialogOpen = ref(false);

    /** Takes the count from the storage, which is not reactive: after a read and after a change of the file. */
    function syncUnplaced() {
        unplacedCount.value = storage()?.unplaced.length ?? 0;
    }

    function requestDeleteUnplaced() {
        if (unplacedCount.value && canWrite.value && !saving.value) deleteUnplacedDialogOpen.value = true;
    }

    async function onDeleteUnplacedDialogClose(answer) {
        deleteUnplacedDialogOpen.value = false;
        const current = storage();
        if (answer !== 'confirm' || !current || saving.value) return;
        const gone = goneCheck();
        saving.value = true;
        try {
            const result = await current.deleteUnplaced();
            if (!gone()) onDeleted(result);
        } catch (e) {
            // The storage says "Failed to delete measurements: <reason>"
            if (!gone()) error.value = e instanceof Error ? e.message : String(e);
        } finally {
            saving.value = false;
        }
    }

    return { unplacedCount, deleteUnplacedDialogOpen, syncUnplaced, requestDeleteUnplaced, onDeleteUnplacedDialogClose };
}
