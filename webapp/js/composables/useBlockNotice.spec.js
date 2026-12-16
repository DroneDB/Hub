/**
 * The viewer of one block of a model exported in blocks says that it is a block and opens the whole model in the 3D
 * viewer; a model that is not a block, or a folder that cannot be read, shows no notice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { defineComponent, h, shallowRef } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import ddb from 'ddb';
import { useBlockNotice } from './useBlockNotice';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => router }));

const T = ddb.entry.type;
const SOURCE = { georefSource: 'terra_obj/metadata.xml' };
const block = i => ({ path: `terra_obj/Block${i}/Block${i}.obj`, type: T.MODEL, properties: SOURCE });

/** A dataset whose search finds the two blocks of terra_obj; `wait` holds the answers back */
function datasetOf({ fail = false, wait = null } = {}) {
    return {
        org: 'o', ds: 'd',
        search: async () => {
            if (wait) await wait;
            if (fail) throw new Error('403');
            return [block(0), block(1)];
        }
    };
}

function host(dataset, entry, { embed = false } = {}) {
    let state;
    const Host = defineComponent({ setup() { state = useBlockNotice({ dataset: shallowRef(dataset), entry }); return () => h('div'); } });
    mount(Host, { global: { provide: { embed } } });
    return () => state.notice.value;
}

beforeEach(() => router.push.mockReset());

describe('useBlockNotice', () => {
    it('says which model the block is part of and opens the whole model, as Viewer only from a viewer that is one', async () => {
        for (const embed of [false, true]) {
            const notice = host(datasetOf(), shallowRef(block(1)), { embed });
            await flushPromises();
            expect(notice()).toMatchObject({ severity: 'info', text: 'Block1 is one of the 2 blocks of terra_obj.', action: { label: 'Open complete 3D model' } });
            notice().action.run();
            const to = router.push.mock.lastCall[0];
            expect(to).toMatch(/\/view\/.+\/unified/);
            expect(to.includes('?')).toBe(embed);
            notice().dismiss();
            expect(notice()).toBeNull();
        }
    });

    it('shows nothing for a model that is not a block, nor when the folder cannot be read', async () => {
        for (const [dataset, entry] of [[datasetOf(), { path: 'other/house.obj', type: T.MODEL }], [datasetOf({ fail: true }), block(1)]]) {
            const notice = host(dataset, shallowRef(entry));
            await flushPromises();
            expect(notice()).toBeNull();
        }
    });

    it('drops the answer about a model left before it came', async () => {
        let release;
        const entry = shallowRef(block(0));
        const notice = host(datasetOf({ wait: new Promise(r => { release = r; }) }), entry);
        entry.value = { path: 'other/house.obj', type: T.MODEL };
        release();
        await flushPromises();
        expect(notice()).toBeNull();
    });
});
