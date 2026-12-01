// @ts-check
/**
 * useDetailRecovery - what the bm3d model viewer does when the browser takes the WebGL context away
 * (it ran out of graphics memory): the model is opened again one level of detail lower than the one
 * in effect, and that reduction is kept for this viewer only. The lowest level lost again is not
 * tried again: the viewer says so and offers a reload.
 *
 * The detail in effect is the one the user chose (the preference) unless a loss has reduced it. The
 * reduction is not saved: it is dropped when the user chooses another detail, or goes back to their
 * level with the action of the notice. Whenever the detail in effect changes `apply` is called, at
 * once, so the model opened next already asks for the nodes of that detail.
 *
 *   const recovery = useDetailRecovery({ preference: detail, apply: applyDetail });
 *   createModelStage({ ..., onContextLost: recovery.lost, onContextRestored: () => { if (recovery.restored()) reopen(); } });
 *   recovery.opened();                // the model is open again
 *   <ViewerNotice v-bind="recovery.notice.value" />
 */
import { computed, ref, watch } from 'vue';
import { DETAIL_PRESETS, detailLevelOf, lowerDetail } from './detailPresets';

/** @typedef {import('./detailPresets').DetailLevel} DetailLevel */

export const RESTORING_TEXT = 'The browser ran out of graphics memory. Restoring the model...';
export const FAILED_TEXT = 'The browser ran out of graphics memory again and the model could not be restored. Reload the page to try again.';
export const REDUCED_TEXT = 'Detail reduced on this device to keep the model open';

/**
 * @param {object} options
 * @param {{ value: unknown }} options.preference  the stored detail of the user (a ref)
 * @param {(level: DetailLevel) => void} options.apply  puts a detail in force on the open viewer
 * @param {() => void} [options.reload]  reloads the page (the action of the failure notice)
 */
export function useDetailRecovery({ preference, apply, reload = () => window.location.reload() }) {
    /** The level a loss has reduced the detail to, or null. */
    const reduced = ref(/** @type {DetailLevel | null} */ (null));
    /**
     * '' while the model is drawn; 'lost' from the loss until the context is back; 'restoring' from then until the model
     * is open again; 'failed' when the lowest detail was lost.
     */
    const state = ref(/** @type {'' | 'lost' | 'restoring' | 'failed'} */ (''));

    const chosen = computed(() => detailLevelOf(preference.value));
    /** The detail in effect: the reduced one, else the user's. */
    const level = computed(() => reduced.value ?? chosen.value);
    // Sync: a change of the user's choice or of the reduction is in force before anything reads it. A new choice of the
    // user ends the reduction (their choice is the detail from then on, until the next loss)
    watch(chosen, () => { reduced.value = null; }, { flush: 'sync' });
    watch(level, value => apply(value), { flush: 'sync' });

    /** The context is gone. The lowest level cannot be reduced: that loss is final. */
    function lost() {
        state.value = lowerDetail(level.value) ? 'lost' : 'failed';
    }

    /**
     * The context is back: reduces the detail one level.
     * @returns {boolean} whether the model is to be opened again (at the new level)
     */
    function restored() {
        // One restore per loss
        if (state.value !== 'lost') return false;
        const next = lowerDetail(level.value);
        if (!next) {
            state.value = 'failed';
            return false;
        }
        state.value = 'restoring';
        reduced.value = next;
        return true;
    }

    /** The model is open again: the loss is over. */
    function opened() {
        if (state.value === 'restoring') state.value = '';
    }

    /** Back to the level the user chose. */
    function backToChosen() {
        reduced.value = null;
    }

    /** The notice over the viewer (the props of ViewerNotice), or null. */
    const notice = computed(() => {
        if (state.value === 'failed') return { severity: 'error', text: FAILED_TEXT, action: { label: 'Reload', run: reload } };
        if (state.value === 'lost' || state.value === 'restoring') return { severity: 'info', text: RESTORING_TEXT };
        if (reduced.value) {
            return { severity: 'warn', text: REDUCED_TEXT, action: { label: `Back to ${DETAIL_PRESETS[chosen.value].label}`, run: backToChosen } };
        }
        return null;
    });

    return { level, reduced, state, notice, lost, restored, opened, backToChosen };
}
