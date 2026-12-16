/**
 * The location bar: the path of the folder shown and the actions on it (Refresh) at its end, in
 * every folder, the root too; and how many files and folders the list holds, with the size of the files.
 */
import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import ExplorerLocationBar from './ExplorerLocationBar.vue';

const refreshTool = onClick => ({ id: 'refresh', title: 'Refresh', icon: 'fa-solid fa-rotate-right', onClick });
const mountBar = props => mount(ExplorerLocationBar, { props, global: { plugins: [PrimeVue] } });

describe('ExplorerLocationBar', () => {
    it('keeps Refresh at the end of the path, and runs it', async () => {
        const onClick = vi.fn();
        const w = mountBar({ path: 'a/b', rootPath: '/', tools: [refreshTool(onClick)] });
        expect(w.find('[aria-current="location"]').text()).toBe('b');
        const refresh = w.find('[data-tool="refresh"]');
        expect(refresh.attributes('aria-label')).toBe('Refresh');
        await refresh.trigger('click');
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('shows the name of a labelled tool next to its icon', () => {
        const w = mountBar({ path: 'terra_obj', tools: [{ id: 'open-model-set', title: 'Open complete 3D model', icon: 'fa-solid fa-cubes', showLabel: true }, refreshTool(vi.fn())] });
        expect(w.find('[data-tool="open-model-set"]').text()).toBe('Open complete 3D model');
        expect(w.find('[data-tool="refresh"]').text()).toBe('');
    });

    it('is there at the root too: the home icon is the folder shown', () => {
        const w = mountBar({ path: '', tools: [refreshTool(vi.fn())] });
        expect(w.find('[aria-current="location"]').attributes('aria-label')).toBe('Root folder');
        expect(w.find('[data-tool="refresh"]').exists()).toBe(true);
    });

    it('passes the navigation of the path on', async () => {
        const w = mountBar({ path: 'a/b', rootPath: '/' });
        await w.findAll('button')[1].trigger('click');
        expect(w.emitted('navigate')).toEqual([['a']]);
        expect(w.find('[data-tool]').exists()).toBe(false);
    });

    describe('what the list holds', () => {
        const { GEOIMAGE, DIRECTORY } = ddb.entry.type;
        const item = (path, type, size = 0) => ({ path, label: path, entry: { path, type, size } });
        const photos = [item('a.jpg', GEOIMAGE, 3 * 1048576), item('b.jpg', GEOIMAGE, 1048576)];
        const summaryOf = w => w.find('.explorer-location-summary').text();

        it('is counted, with the size of the files, and follows the list', async () => {
            const w = mountBar({ path: 'a', files: photos });
            expect(summaryOf(w)).toBe('2 files (4 MB)');
            await w.setProps({ files: [...photos, item('sub', DIRECTORY)] });
            expect(summaryOf(w)).toBe('2 files (4 MB) and 1 folder');
        });

        it('is not said while the folder is read (the files are those of the folder left), nor for an empty list', async () => {
            const w = mountBar({ path: 'b', files: photos, loading: true });
            expect(summaryOf(w)).toBe('');
            await w.setProps({ files: [], loading: false });
            expect(summaryOf(w)).toBe('');
        });
    });
});
