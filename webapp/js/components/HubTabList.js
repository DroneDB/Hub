// @ts-check
/**
 * PrimeVue's TabList, with a Next arrow that goes away at the end of a list that scrolls.
 *
 * The arrows lie over the edges of the list, so an arrow that stays at the end covers the last tab, and no scrolling
 * brings the tab out from under it. PrimeVue hides Next when the scroll position equals the scroll width less the
 * width of the list. The browser rounds both widths to whole pixels, and the position is a fraction on a screen scaled
 * by 125 % or 150 % (102.4 of "103", 102 of "101"): the two were never equal there. Here the end is reached when no
 * more than the pixel of that rounding is left.
 */
import TabList from 'primevue/tablist';

/** What the rounding of the two widths can leave at the end of the list, in pixels */
const ROUNDING = 1;

// The component as PrimeVue defines it: its typings hide the options
const base = /** @type {any} */ (TabList);

// A copy, not `extends`: Vue does not take the render function of a component that is extended
/** @type {typeof TabList} */
export default {
    ...base,
    methods: {
        ...base.methods,
        /** Called by PrimeVue when the list is mounted, updated, scrolled or resized */
        updateButtonState() {
            if (this.$pcTabs.isVertical()) {
                base.methods.updateButtonState.call(this);
                return;
            }
            const { scrollLeft, scrollWidth, clientWidth } = this.$refs.content;
            // Negative in a right-to-left page
            const scrolled = Math.abs(scrollLeft);
            this.isPrevButtonEnabled = scrolled > 0;
            this.isNextButtonEnabled = scrollWidth - clientWidth - scrolled > ROUNDING;
        }
    }
};
