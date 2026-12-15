/**
 * useRasterLayers - the georaster list of the dataset map: the
 * rows of the opacity panel (top first, the reverse of the OpenLayers collection), the
 * global or per-layer opacity, reordering, and dimming of selected rasters.
 *
 * On the dataset map a lone raster has the one opacity control and always shows. In a view the
 * panel has a row for it as for any other (its own opacity and eye), so the rows decide whatever
 * their number (`perRow`).
 *
 * The timeline of a view (`timeline`) shows one layer at a time, and the one it leaves while the next loads: it is
 * passed in as split compare is, and never written into the rows, so the eyes and the opacities are as they were when it
 * turns off.
 *
 *   const rasters = useRasterLayers({ group, vectorLayers, splitMode: () => ..., perRow: () => ... });
 *   rasters.syncRasterLayers(fileLayers.rasterSlots);
 */
import { ref, watch, markRaw } from 'vue';
import { isPlantHealthCapable } from '@/libs/entryTypes';
import { layerLabels } from '@/libs/map/layerLabels';
import { rasterLayerPath } from '@/libs/map/rasterLayers';

/**
 * @param {object} ctx
 * @param {import('vue').Ref<any>} ctx.group          the rasters' LayerGroup
 * @param {import('vue').Ref<any[]>} ctx.vectorLayers  redrawn on restyle (their style reads the selection)
 * @param {() => boolean} ctx.splitMode               split compare shows every raster opaque
 * @param {() => boolean} [ctx.perRow]                 the rows set opacity and visibility even for a lone raster (a view)
 * @param {() => ({ current: string, previous: string|null, layers: Set<string> } | null)} [ctx.timeline]
 *   the layers the timeline shows while it is on, else null: `layers` are the layers of the view, of which only `current`
 *   and `previous` (the layer it leaves, drawn below it) show; a raster that is no layer of the view (the base file) stays as its row says
 */
export function useRasterLayers({ group, vectorLayers, splitMode, perRow = () => false, timeline = () => null }) {
    // [{ name, path, olLayer, opacity, visible, plantHealthCapable, placeholder }], top first; a
    // placeholder row (olLayer null) keeps the place of a raster that cannot be drawn
    const rasterLayerList = ref([]);
    const rasterOpacity = ref(1.0);
    const hasRasters = ref(false);
    // The collection holds the order of the timeline (the layer it leaves below the one it shows) and not the rows' own
    let timelineOrdered = false;

    /** Puts the group's layers in the order of the list (OL draws the last on top, the list is top first). */
    function applyListOrder(list) {
        const olLayers = group.value.getLayers();
        const wanted = [];
        for (let i = list.length - 1; i >= 0; i--) if (list[i].olLayer) wanted.push(list[i].olLayer);
        const current = olLayers.getArray();
        // Untouched when it is in order already: a reset of the collection redraws the rasters
        if (wanted.length === current.length && wanted.every((l, i) => l === current[i])) return;
        olLayers.clear();
        wanted.forEach(l => olLayers.push(l));
    }

    /**
     * Rebuilds the list from the raster slots (file order, the last drawn on top), keeping
     * each layer's opacity and visibility. Names are the file names, with enough of the folders
     * to tell apart files of the same name.
     * With `keepOrder` the rows that stay keep the order they have in the list (the user's) and
     * the new rows go on top of them, the last file highest; a view does without it, its
     * order is the one of its state.
     * @param {{ file: any, olLayer: any }[]} slots
     * @param {{ keepOrder?: boolean }} [options]
     */
    function syncRasterLayers(slots, { keepOrder = false } = {}) {
        const rows = slots.map(({ file, olLayer }) => ({
            path: file.entry ? file.entry.path : file.placeholder.path,
            file,
            olLayer
        }));
        const labels = layerLabels(rows.map(r => r.path));
        const previous = rasterLayerList.value;
        const built = rows.map(({ path, file, olLayer }) => {
            const existing = previous.find(r => r.path === path);
            return {
                name: labels.get(path) || path,
                path,
                // markRaw: a reactive proxy would break identity checks and slow OpenLayers
                olLayer: olLayer ? markRaw(olLayer) : null,
                opacity: existing ? existing.opacity : 1.0,
                visible: existing ? existing.visible !== false : true,
                plantHealthCapable: !!file.entry && isPlantHealthCapable(file.entry),
                placeholder: file.placeholder || null
            };
        });
        const newestFirst = built.reverse();
        if (!keepOrder) {
            rasterLayerList.value = newestFirst;
            return;
        }
        const byPath = new Map(newestFirst.map(r => [r.path, r]));
        const kept = previous.filter(r => byPath.has(r.path)).map(r => byPath.get(r.path));
        const keptPaths = new Set(kept.map(r => r.path));
        rasterLayerList.value = [...newestFirst.filter(r => !keptPaths.has(r.path)), ...kept];
        if (group.value) applyListOrder(rasterLayerList.value);
    }

    function handleRasterLayerReorder({ fromIndex, toIndex }) {
        const updated = [...rasterLayerList.value];
        const [moved] = updated.splice(fromIndex, 1);
        updated.splice(toIndex, 0, moved);
        rasterLayerList.value = updated;
        applyListOrder(updated);
    }

    /** Shows or hides a layer; its opacity value stays for when it shows again. */
    function toggleRasterLayerVisible(path) {
        rasterLayerList.value = rasterLayerList.value.map(r => (r.path === path ? { ...r, visible: !r.visible } : r));
    }

    /**
     * The rows with the layer the timeline leaves directly below the one it shows (top first), so the layer that stays
     * is drawn under the new one, whatever the order of the layers in the view.
     * @param {any[]} list @param {{ current: string, previous: string|null }} shown
     */
    function timelineOrder(list, { current, previous }) {
        const left = previous && list.find(r => r.path === previous);
        if (!left || previous === current || !list.some(r => r.path === current)) return list;
        const rest = list.filter(r => r !== left);
        rest.splice(rest.findIndex(r => r.path === current) + 1, 0, left);
        return rest;
    }

    /** What a layer shows with, by its row: its opacity and whether its eye is open (the one raster of the dataset map has neither). */
    function rowSettings(layer, perLayer) {
        if (!perLayer) return { opacity: rasterOpacity.value, visible: true };
        // By path: the list holds proxied rows, identity is unreliable
        const path = rasterLayerPath(layer);
        const row = rasterLayerList.value.find(r => r.path === path);
        return { opacity: row ? row.opacity : 1.0, visible: row ? row.visible !== false : true };
    }

    function updateRastersOpacity() {
        if (!group.value) return;
        const rasters = group.value.getLayers();
        hasRasters.value = rasters.getLength() > 0;
        const shown = timeline();
        if (shown) {
            applyListOrder(timelineOrder(rasterLayerList.value, shown));
            timelineOrdered = true;
        } else if (timelineOrdered) {
            applyListOrder(rasterLayerList.value);
            timelineOrdered = false;
        }
        if (splitMode()) {
            // Every layer shows in split compare, whatever its row says; the row keeps its value
            rasters.forEach(layer => {
                layer.setOpacity(1);
                layer.setVisible(true);
            });
            return;
        }
        // The eye is in the panel of two rows or more (of any number in a view): the only layer of
        // the dataset map always shows, there would be no control to bring it back
        const perLayer = perRow() || rasterLayerList.value.length > 1;
        rasters.forEach(layer => {
            let { opacity, visible } = rowSettings(layer, perLayer);
            // The timeline decides which layers of the view show (the eyes decide what its stops are); the opacity stays the row's.
            // A layer that is not visible draws nothing and asks for no tile
            const path = rasterLayerPath(layer);
            if (shown && path && shown.layers.has(path)) visible = path === shown.current || path === shown.previous;
            // Dim selected layers slightly
            if (layer.file && layer.file.selected) opacity *= 0.8;
            layer.setOpacity(opacity);
            layer.setVisible(visible);
        });
        vectorLayers.value.forEach(layer => {
            if (layer.getSource()) layer.getSource().changed();
        });
    }

    watch(rasterOpacity, updateRastersOpacity);
    watch(rasterLayerList, updateRastersOpacity, { deep: true });

    return { rasterLayerList, rasterOpacity, hasRasters, syncRasterLayers, handleRasterLayerReorder, toggleRasterLayerVisible, updateRastersOpacity };
}
