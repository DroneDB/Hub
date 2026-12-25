// @ts-check
/** The props the Jobs page gives to the component of every tab (see features/admin/jobs/JobsPage.vue). */
export const jobsTabProps = {
    /** The live snapshot (libs/jobs/types JobsSnapshot), frozen while paused; null until the first one */
    snapshot: { type: /** @type {import('vue').PropType<import('./types').JobsSnapshot | null>} */ (Object), default: null },
    /** The user paused the updates: the reads of the tab stop (useJobsPoll takes it) */
    paused: { type: Boolean, default: false },
    /** Changes at each refresh of the page: the tab reads its data again, during a pause too (useJobsPoll takes it) */
    refreshSignal: { type: Number, default: 0 }
};
