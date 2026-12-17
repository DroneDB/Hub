/** The properties views read the names of the bands of the raster they show, the last one asked for only. */
import { describe, it, expect, vi } from 'vitest';
import { effectScope, ref, nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import ddb from 'ddb';
import { useBandNames } from './useBandNames';

const entryOf = path => ({ path, type: ddb.entry.type.GEORASTER, properties: { bands: ['Gray', 'Gray', 'Gray'].map(colorInterp => ({ type: 'UInt16', colorInterp })) } });

describe('useBandNames', () => {
    it('reads the names of the file shown, and keeps those of the last file when the answers cross', async () => {
        const answers = {};
        const dataset = { getRasterInfo: vi.fn(path => new Promise(resolve => { answers[path] = resolve; })) };
        const file = ref({ entry: entryOf('a.tif') });
        const scope = effectScope();
        const names = scope.run(() => useBandNames(() => dataset, () => file.value));
        file.value = { entry: entryOf('b.tif') };
        await nextTick();
        answers['b.tif']({ bands: [{ index: 1, name: 'NIR' }, { index: 2, name: 'Red' }, { index: 3, name: 'Green' }] });
        await flushPromises();
        answers['a.tif']({ bands: [{ index: 1, name: 'Old' }] });
        await flushPromises();
        expect(names.value).toEqual(['NIR', 'Red', 'Green']);
        scope.stop();
    });

    it('has none without a dataset', async () => {
        const scope = effectScope();
        const names = scope.run(() => useBandNames(() => null, () => ({ entry: entryOf('a.tif') })));
        await flushPromises();
        expect(names.value).toEqual([]);
        scope.stop();
    });
});
