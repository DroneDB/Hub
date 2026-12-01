// @ts-check
/**
 * useDetailRecovery - what the bm3d model viewer does when the browser takes the WebGL context away (the device
 * ran out of graphics memory, the driver was reset, the page has too many contexts: the event does not say
 * which): the model is opened again one level of detail lower than the one that was lost, and that reduction is
 * kept for this viewer only. The lowest level lost is final: the viewer says so and offers a reload.
 *
 * The detail in effect is the one the user chose (the preference) unless a loss has reduced it. The
 * reduction is not saved: it is dropped when the user chooses another detail, or goes back to their
 * level with the action of the notice. Whenever the detail in effect changes `apply` is called, at
 * once, so the model opened next already asks for the nodes of that detail.
 *
 * The states, and what moves between them (any other event leaves the state as it is):
 *
 *   open       the model is drawn, or is opening for the first time
 *              lost() -> lost, or failed when there is no lower detail; openFailed() -> failed
 *   lost       the context is gone
 *              restored() -> restoring
 *   restoring  the model is being opened again
 *              opened() -> open; lost() -> lost or failed; openFailed() -> failed
 *   failed     the end: the notice has the Reload, and the context is ignored
 *
 *   const recovery = useDetailRecovery({ preference: detail, apply: applyDetail });
 *   createModelStage({ ..., onContextLost: recovery.lost, onContextRestored: () => { if (recovery.restored()) reopen(); } });
 *   recovery.opened();                // the model is open again
 *   recovery.openFailed();            // it cannot be opened
 *   <ViewerNotice v-bind="recovery.notice.value" />
 */
import { computed, ref, watch } from 'vue';
import { DETAIL_PRESETS, coarserDetail, detailLevelOf, lowerDetail } from './detailPresets';

/** @typedef {import('./detailPresets').DetailLevel} DetailLevel */
/** @typedef {'open' | 'lost' | 'restoring' | 'failed'} RecoveryState */

export const RESTORING_TEXT = 'The browser took the graphics context away. Restoring the model...';
export const FAILED_TEXT = 'The browser took the graphics context away and the model could not be restored. Reload the page to try again.';
export const OPEN_FAILED_TEXT = 'The model could not be opened. Reload the page to try again.';
export const REDUCED_TEXT = 'Detail reduced on this device to keep the model open';

/**
 * @param {object} options
 * @param {{ value: unknown }} options.preference  the stored detail of the user (a ref)
 * @param {(level: DetailLevel) => void} options.apply  puts a detail in force on the open viewer
 * @param {() => void} [options.reload]  reloads the page (the Reload of the notice)
 */
export function useDetailRecovery({ preference, apply, reload = () => window.location.reload() }) {
    const state = ref(/** @type {RecoveryState} */ ('open'));
    /** Why the recovery has ended. */
    const failure = ref('');
    /** The level a loss has reduced the detail to, or null. */
    const reduced = ref(/** @type {DetailLevel | null} */ (null));
    /** The user has closed the notice of the reduction. */
    const dismissed = ref(false);
    /**
     * The level below the one that was in effect at the last loss. It is taken at the loss: the user can choose another
     * detail before the context is back. @type {DetailLevel | null}
     */
    let belowLost = null;

    const chosen = computed(() => detailLevelOf(preference.value));
    /** The detail in effect: the reduced one, else the user's. */
    const level = computed(() => reduced.value ?? chosen.value);
    // Sync: a change of the user's choice or of the reduction is in force before anything reads it. A new choice of the
    // user ends the reduction (their choice is the detail from then on, until the next loss)
    watch(chosen, () => { reduced.value = null; }, { flush: 'sync' });
    watch(level, value => apply(value), { flush: 'sync' });

    /** @param {string} text */
    function fail(text) {
        failure.value = text;
        state.value = 'failed';
    }

    /** The context is gone. The lowest level cannot be reduced: that loss is final. */
    function lost() {
        if (state.value !== 'open' && state.value !== 'restoring') return;
        belowLost = lowerDetail(level.value);
        if (belowLost) state.value = 'lost';
        else fail(FAILED_TEXT);
    }

    /**
     * The context is back: the detail is below the one that was lost, and not finer than one the user chose meanwhile.
     * @returns {boolean} whether the model is to be opened again (at that level)
     */
    function restored() {
        // One restore per loss
        if (state.value !== 'lost' || !belowLost) return false;
        state.value = 'restoring';
        const next = coarserDetail(belowLost, level.value);
        // What the user chose themselves is not a reduction
        reduced.value = next === chosen.value ? null : next;
        dismissed.value = false;
        return true;
    }

    /** The model is open again: the loss is over. */
    function opened() {
        if (state.value === 'restoring') state.value = 'open';
    }

    /** The model cannot be opened, for the first time or again. */
    function openFailed() {
        if (state.value !== 'failed') fail(OPEN_FAILED_TEXT);
    }

    /** Back to the level the user chose. */
    function backToChosen() {
        reduced.value = null;
    }

    /** Closes the notice of the reduction: the detail stays reduced. */
    function dismiss() {
        dismissed.value = true;
    }

    const reloadAction = { label: 'Reload', run: reload };

    /** The notice over the viewer (the props of ViewerNotice), or null. */
    const notice = computed(() => {
        if (state.value === 'failed') return { severity: 'error', text: failure.value, action: reloadAction };
        // The context may never come back, or the model may never open: the user can always reload
        if (state.value !== 'open') return { severity: 'info', text: RESTORING_TEXT, action: reloadAction };
        if (reduced.value && !dismissed.value) {
            return { severity: 'warn', text: REDUCED_TEXT, action: { label: `Back to ${DETAIL_PRESETS[chosen.value].label}`, run: backToChosen }, dismiss };
        }
        return null;
    });

    return { level, reduced, state, notice, lost, restored, opened, openFailed, backToChosen };
}
