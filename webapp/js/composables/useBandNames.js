// @ts-check
/**
 * useBandNames - the names of the bands of the raster a properties view shows, as Plant Health has them (the raster info,
 * readBandNames): the view writes them in place of the colour interpretation of the file (Gray for every band of a
 * multispectral raster). [] while they are read, for a raster whose info is not read, and when the read fails.
 *
 *   const bandNames = useBandNames(() => props.dataset, () => props.file);
 *   buildAllProperties(file, units, { bandNames: bandNames.value })
 */
import { ref, watch } from 'vue';
import { readBandNames } from '@/libs/map/rasterDefaultBands';

/**
 * @param {() => any} dataset  the dataset (getRasterInfo)
 * @param {() => { entry?: any } | null | undefined} file  the file on show
 * @returns {import('vue').Ref<string[]>}
 */
export function useBandNames(dataset, file) {
    const names = ref(/** @type {string[]} */ ([]));
    let asked = 0;
    watch(() => [dataset(), file()?.entry], async ([ds, entry]) => {
        const mine = ++asked;
        names.value = [];
        if (!ds || !entry || typeof ds.getRasterInfo !== 'function') return;
        const read = await readBandNames(ds, entry.path, entry);
        // Another file was asked for meanwhile: its names only
        if (mine === asked) names.value = read;
    }, { immediate: true });
    return names;
}
