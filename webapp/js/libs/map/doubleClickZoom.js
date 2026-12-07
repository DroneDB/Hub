// @ts-check
/**
 * The double click of a map is a tool's while the tool runs: a drawing tool finishes its shape with it, the edit of the
 * measurements opens the properties of the one under the pointer. OpenLayers' DoubleClickZoom would zoom the map in on
 * the same double click, so a tool holds it off while it runs.
 *
 * The holds of one map are counted: the zoom comes back when the last holder releases it, in the state it had before
 * the first hold (a map that never zoomed on a double click does not start to).
 */
import DoubleClickZoom from 'ol/interaction/DoubleClickZoom';
import { toRaw } from 'vue';

/** @typedef {{ count: number, states: [DoubleClickZoom, boolean][] }} Hold */

/** The holds of each map. @type {WeakMap<object, Hold>} */
const holdsByMap = new WeakMap();

/**
 * Holds the double-click zoom of a map off until the returned function is called (once; a second call does nothing).
 * @param {import('ol/Map').default | null | undefined} map
 * @returns {() => void} the release
 */
export function holdDoubleClickZoom(map) {
    if (!map) return () => {};
    const raw = toRaw(map);
    let hold = holdsByMap.get(raw);
    if (!hold) {
        /** @type {[DoubleClickZoom, boolean][]} */
        const states = [];
        raw.getInteractions().forEach(interaction => {
            if (interaction instanceof DoubleClickZoom) states.push([interaction, interaction.getActive()]);
        });
        hold = { count: 0, states };
        holdsByMap.set(raw, hold);
        for (const [interaction] of states) interaction.setActive(false);
    }
    hold.count++;
    const held = hold;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (--held.count > 0) return;
        if (holdsByMap.get(raw) === held) holdsByMap.delete(raw);
        for (const [interaction, wasActive] of held.states) interaction.setActive(wasActive);
    };
}
