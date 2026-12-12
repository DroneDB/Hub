import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import TransferDialog from './TransferDialog.vue';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { ApiError } from '@/libs/ddb/apiError';
import { SOURCE_GONE_NOTICE } from '@/libs/dataset/transferMode';

const { transferObj, writable, getOrganizations, info, list } = vi.hoisted(() => {
    const writable = { canRead: true, canWrite: true, canDelete: false, canManageMembers: false, isMember: true };
    return {
        transferObj: vi.fn(),
        info: vi.fn(),
        list: vi.fn(),
        writable,
        getOrganizations: vi.fn(async () => [{ org: { slug: 'dest', name: 'Dest', permissions: writable } }])
    };
});
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        orgs: { getOrganizations },
        Organization: () => ({ Dataset: () => ({ transferObj, info, list }), datasets: async () => [] })
    }
}));

const WindowStub = {
    props: ['title', 'confirmLabel', 'confirmIcon', 'confirmDisabled', 'busy'],
    emits: ['confirm', 'close'],
    template: '<div><h1 data-title>{{ title }}</h1><slot /><button data-confirm :data-icon="confirmIcon" @click="$emit(\'confirm\')">{{ confirmLabel }}</button></div>'
};

const files = [{ entry: { path: 'a/one.jpg' } }, { entry: { path: 'two.jpg' } }];

// The level of the user in the source dataset: 0 Read Only, 1 Read/Write, 2 Read/Write/Delete, 3 Admin
const asLevel = level => info.mockResolvedValue([{ properties: { permissions: permissionsOfLevel(level) } }]);

async function open(props) {
    const w = mount(TransferDialog, {
        props: { files, sourceOrg: 'org', sourceDs: 'ds', ...props },
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
    });
    await flushPromises();
    await w.setData({ destOrg: 'dest', destDs: 'target', destPath: 'in' });
    return w;
}

const checkbox = w => w.find('[data-delete-source] input[type="checkbox"]');
const confirm = async w => { await w.find('[data-confirm]').trigger('click'); await flushPromises(); };

describe('TransferDialog', () => {
    beforeEach(() => {
        transferObj.mockReset().mockResolvedValue(undefined);
        info.mockReset();
        asLevel(1);
        // The folder of every file still lists it
        list.mockReset().mockImplementation(async () => files.map(f => ({ path: f.entry.path })));
    });

    it('copies the files by default: the server is told to keep the source, and the texts say copy', async () => {
        const w = await open({});
        expect(w.find('[data-title]').text()).toBe('Copy to Another Dataset');
        expect(w.find('[data-confirm]').text()).toBe('Copy to dataset');
        expect(w.find('[data-confirm]').attributes('data-icon')).toBe('fa-solid fa-copy');
        expect(w.find('[data-transfer-note]').text()).toBe('The files are copied: they stay in this dataset too.');
        await confirm(w);
        expect(transferObj).toHaveBeenCalledTimes(2);
        // The destination is the full path each file gets: the chosen folder and its own name
        expect(transferObj).toHaveBeenCalledWith('a/one.jpg', 'dest', 'target', 'in/one.jpg', false, true);
        expect(transferObj).toHaveBeenCalledWith('two.jpg', 'dest', 'target', 'in/two.jpg', false, true);
        expect(w.vm.statusMessage).toBe('Copy Complete');
        expect(w.emitted('close')).toBeUndefined();
    });

    it('sends no destination path when no folder is chosen, and one per file when the folder ends with a slash', async () => {
        const w = await open({});
        await w.setData({ destPath: '' });
        await confirm(w);
        expect(transferObj.mock.calls.map(call => call[3])).toEqual(['', '']);

        transferObj.mockClear();
        const again = await open({});
        await again.setData({ destPath: 'archive/2026/' });
        await confirm(again);
        expect(transferObj.mock.calls.map(call => call[3])).toEqual(['archive/2026/one.jpg', 'archive/2026/two.jpg']);
    });

    it('reports the files that went when a later one fails, and a retry sends only the rest', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        transferObj.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => { throw new Error('Quota'); });
        const w = await open({});
        await confirm(w);
        expect(w.vm.errorMessage).toBe('Copy failed: Quota');

        await confirm(w);
        // The first file went once: the retry sends the second only
        expect(transferObj.mock.calls.map(call => call[0])).toEqual(['a/one.jpg', 'two.jpg', 'two.jpg']);

        transferObj.mockReset().mockResolvedValue(undefined);
        transferObj.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => { throw new Error('Quota'); });
        const failed = await open({});
        await confirm(failed);
        failed.findComponent(WindowStub).vm.$emit('close');
        expect(failed.emitted('close')[0][0]).toBe('transferred');
        expect(failed.emitted('close')[0][1].map(f => f.entry.path)).toEqual(['a/one.jpg']);
        // The page learns that the source was kept
        expect(failed.emitted('close')[0][2]).toBe(true);
    });

    it('closes with the plain button id when nothing was sent', async () => {
        const w = await open({});
        w.findComponent(WindowStub).vm.$emit('close');
        expect(w.emitted('close')[0][0]).toBe('close');
    });

    it('says the copy failed when the server refuses it', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        transferObj.mockImplementation(async () => { throw new Error('Forbidden'); });
        const w = await open({});
        await confirm(w);
        expect(w.vm.errorMessage).toBe('Copy failed: Forbidden');
    });

    describe('Delete source', () => {
        it.each([[0, 'Read Only', false], [1, 'Read/Write', false], [2, 'Read/Write/Delete', true], [3, 'Admin', true]])(
            'at level %i (%s) is %s in the dialog, unchecked', async (level, _name, shown) => {
                asLevel(level);
                const w = await open({});
                expect(w.find('[data-delete-source]').exists()).toBe(shown);
                if (shown) {
                    expect(checkbox(w).element.checked).toBe(false);
                    expect(w.find('[data-delete-source] label').text()).toBe('Delete source');
                }
            });

        it('is not offered while the permissions of the source are unknown', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            info.mockRejectedValue(new Error('down'));
            const w = await open({});
            expect(w.find('[data-delete-source]').exists()).toBe(false);
            await confirm(w);
            expect(transferObj.mock.calls.every(call => call[5] === true)).toBe(true);
        });

        it('sends keepSource=false when checked, and says the files are removed after the copy', async () => {
            asLevel(2);
            const w = await open({});
            await checkbox(w).setValue(true);
            expect(w.find('[data-transfer-note]').text()).toBe('The files are removed from this dataset after the copy.');
            // One action: the title and the button do not change
            expect(w.find('[data-title]').text()).toBe('Copy to Another Dataset');
            expect(w.find('[data-confirm]').text()).toBe('Copy to dataset');
            await confirm(w);
            expect(transferObj).toHaveBeenCalledWith('a/one.jpg', 'dest', 'target', 'in/one.jpg', false, false);
            expect(transferObj).toHaveBeenCalledWith('two.jpg', 'dest', 'target', 'in/two.jpg', false, false);
            expect(w.vm.statusMessage).toBe('Copy Complete, Source Deleted');
        });

        it('sends keepSource=true when left unchecked', async () => {
            asLevel(2);
            const w = await open({});
            await confirm(w);
            expect(transferObj.mock.calls.map(call => call[5])).toEqual([true, true]);
        });

        it('is unchecked each time the dialog opens: it is not remembered', async () => {
            asLevel(2);
            const first = await open({});
            await checkbox(first).setValue(true);
            expect(checkbox(first).element.checked).toBe(true);
            first.unmount();
            const second = await open({});
            expect(checkbox(second).element.checked).toBe(false);
            await confirm(second);
            expect(transferObj.mock.calls.every(call => call[5] === true)).toBe(true);
        });

        it('says the source was deleted in the progress, the error and the close of the dialog', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            asLevel(3);
            let release;
            transferObj.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockImplementationOnce(async () => { throw new Error('Quota'); });
            const w = await open({});
            await checkbox(w).setValue(true);
            await w.find('[data-confirm]').trigger('click');
            expect(w.vm.statusMessage).toBe('Copying and deleting source: a/one.jpg...');
            release();
            await flushPromises();
            expect(w.vm.errorMessage).toBe('Copy and delete source failed: Quota');
            // What went is reported with the way the source was treated, and the choice is locked for the retry
            expect(checkbox(w).element.disabled).toBe(true);
            w.findComponent(WindowStub).vm.$emit('close');
            expect(w.emitted('close')[0][2]).toBe(false);
        });

        it('is not sent by a user without delete access even if the choice was made', async () => {
            asLevel(1);
            const w = await open({});
            await w.setData({ deleteSource: true });
            await confirm(w);
            expect(transferObj.mock.calls.map(call => call[5])).toEqual([true, true]);
        });
    });

    describe('a source that is gone', () => {
        const notFound = new ApiError('Cannot find source entry', 404);

        beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

        it('closes the dialog with the stale id, with no raw server message, when the folder no longer lists the file', async () => {
            asLevel(2);
            transferObj.mockRejectedValueOnce(notFound);
            list.mockResolvedValue([{ path: 'a/other.jpg' }]);
            const w = await open({});
            await checkbox(w).setValue(true);
            await confirm(w);
            expect(list).toHaveBeenCalledWith('a');
            expect(w.emitted('close')).toEqual([['stale', [], false]]);
            expect(w.vm.errorMessage).toBeNull();
            expect(w.text()).not.toContain('Cannot find source entry');
        });

        it('reports the files that went before the one that was gone', async () => {
            transferObj.mockImplementationOnce(async () => undefined).mockRejectedValueOnce(notFound);
            list.mockResolvedValue([]);
            const w = await open({});
            await confirm(w);
            const [id, sent, keepSource] = w.emitted('close')[0];
            expect(id).toBe('stale');
            expect(sent.map(f => f.entry.path)).toEqual(['a/one.jpg']);
            expect(keepSource).toBe(true);
        });

        it('stays busy while it reads the folder: no second copy and no Close until the check has decided', async () => {
            transferObj.mockRejectedValueOnce(notFound);
            let answer;
            list.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
            const w = await open({});
            await confirm(w);
            expect(list).toHaveBeenCalledTimes(1);
            const win = w.findComponent(WindowStub);
            expect(win.props('busy')).toBe(true);
            expect(win.props('confirmDisabled')).toBe(true);
            // A second click on Copy and a Close while the folder is read do nothing
            await confirm(w);
            win.vm.$emit('close');
            expect(transferObj).toHaveBeenCalledTimes(1);
            expect(w.emitted('close')).toBeUndefined();

            // The source is still listed: the 404 was of the destination, the dialog shows the error and is free again
            answer(files.map(f => ({ path: f.entry.path })));
            await flushPromises();
            expect(w.vm.errorMessage).toBe('Copy failed: Cannot find source entry');
            expect(win.props('busy')).toBe(false);
            expect(w.emitted('close')).toBeUndefined();
        });

        it('keeps the dialog and the server message when the 404 is of the destination: the source is still in its folder', async () => {
            transferObj.mockRejectedValueOnce(new ApiError('Dataset not found', 404));
            const w = await open({});
            await confirm(w);
            expect(w.emitted('close')).toBeUndefined();
            expect(w.vm.errorMessage).toBe('Copy failed: Dataset not found');
        });

        it('keeps the dialog and the message when the folder cannot be read to tell', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            transferObj.mockRejectedValueOnce(notFound);
            list.mockRejectedValue(new Error('down'));
            const w = await open({});
            await confirm(w);
            expect(w.emitted('close')).toBeUndefined();
            expect(w.vm.errorMessage).toBe('Copy failed: Cannot find source entry');
        });

        it('does not look at the folder for a failure that is no 404', async () => {
            transferObj.mockRejectedValueOnce(new ApiError('Conflict', 409));
            list.mockResolvedValue([]);
            const w = await open({});
            await confirm(w);
            expect(list).not.toHaveBeenCalled();
            expect(w.emitted('close')).toBeUndefined();
            expect(w.vm.errorMessage).toBe('Copy failed: Conflict');
            expect(SOURCE_GONE_NOTICE).toBeTruthy();
        });
    });

    it('offers only the organizations the user may write: not the Public ones they can only read', async () => {
        const readOnly = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false };
        getOrganizations.mockResolvedValueOnce([
            { org: { slug: 'mine', name: 'Mine', permissions: { ...writable, canDelete: true, canManageMembers: true } } },
            { org: { slug: 'team', name: 'Team', permissions: writable } },
            { org: { slug: 'open', name: 'Open', isPublic: true, permissions: readOnly } },
            { org: { slug: 'bare', name: 'Bare' } }
        ]);
        const w = await open({});
        expect(w.vm.organizations.map(org => org.slug)).toEqual(['mine', 'team']);
    });

    it('shows the logo of the destination organization in its picker', async () => {
        getOrganizations.mockResolvedValueOnce([
            { org: { slug: 'dest', name: 'Dest', permissions: writable, logoUrl: '/orgs/dest/logo?v=1' } },
            { org: { slug: 'other', name: 'Other', permissions: writable } }
        ]);
        const w = await open({});
        const label = w.find('.p-select-label');
        expect(label.find('img').attributes('src')).toBe('/orgs/dest/logo?v=1');
        expect(label.text()).toBe('Dest');
    });

    it('starts in the current organization, with its datasets loaded', async () => {
        const datasets = vi.fn(async () => [{ slug: 'ds', properties: {} }, { slug: 'other', properties: { meta: { name: { data: 'Other' } } } }]);
        getOrganizations.mockResolvedValueOnce([{ org: { slug: 'org', name: 'Org', permissions: writable } }, { org: { slug: 'dest', name: 'Dest', permissions: writable } }]);
        const spy = vi.spyOn(await import('@/libs/api/sharedRegistry').then(m => m.default), 'Organization')
            .mockImplementation(() => ({ Dataset: () => ({ transferObj }), datasets }));
        const w = mount(TransferDialog, {
            props: { files, sourceOrg: 'org', sourceDs: 'ds' },
            global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
        });
        await flushPromises();
        expect(w.vm.destOrg).toBe('org');
        expect(spy).toHaveBeenCalledWith('org');
        expect(w.vm.datasetOptions).toEqual([
            { label: 'ds', value: 'ds', disabled: true },
            { label: 'Other', value: 'other', disabled: false }
        ]);
        spy.mockRestore();
    });

    it('leaves the organization to choose when the user may not write the current one', async () => {
        const w = mount(TransferDialog, {
            props: { files, sourceOrg: 'org', sourceDs: 'ds' },
            global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
        });
        await flushPromises();
        expect(w.vm.destOrg).toBeNull();
        expect(w.vm.datasetOptions).toEqual([]);
    });

    it('picks the destination path with the folder picker of the destination dataset', async () => {
        const FolderPickerStub = { name: 'FolderPicker', props: ['dataset', 'mode', 'initialPath', 'title'], emits: ['close'], template: '<div data-picker />' };
        const w = mount(TransferDialog, {
            props: { files, sourceOrg: 'org', sourceDs: 'ds' },
            global: { plugins: [PrimeVue], stubs: { Window: WindowStub, FolderPicker: FolderPickerStub } }
        });
        await flushPromises();
        expect(w.find('[data-browse]').attributes('disabled')).toBeDefined();
        await w.setData({ destOrg: 'dest', destDs: 'target' });
        await w.find('[data-browse]').trigger('click');
        const picker = w.findComponent(FolderPickerStub);
        expect(picker.props('mode')).toBe('folder');
        expect(picker.props('dataset')).toBeTruthy();
        picker.vm.$emit('close', { path: 'images/2024', entry: null });
        await flushPromises();
        expect(w.vm.destPath).toBe('images/2024');
        expect(w.find('[data-picker]').exists()).toBe(false);
    });

    it('refuses two items with one name, which would land on one path, and names them before anything is sent', async () => {
        for (const sameName of [[{ entry: { path: 'a/x.jpg' } }, { entry: { path: 'b/X.jpg' } }], [{ entry: { path: 'f1/images' } }, { entry: { path: 'f2/images' } }]]) {
            transferObj.mockClear();
            const w = await open({ files: sameName });
            await w.setData({ overwrite: true });
            for (const destPath of ['in', '']) {
                await w.setData({ destPath });
                await w.find('[data-confirm]').trigger('click');
                await flushPromises();
            }
            expect(transferObj).not.toHaveBeenCalled();
            expect(w.find('[data-same-name]').text()).toContain(sameName.map(f => f.entry.path).join(', '));
            expect(w.findComponent(WindowStub).props('confirmDisabled')).toBe(true);
        }
    });

    it('sends a selected folder once with what it holds: an item inside it is not sent on its own', async () => {
        const w = await open({ files: [{ entry: { path: 'a' } }, { entry: { path: 'a/one.jpg' } }, { entry: { path: 'b.jpg' } }] });
        expect(w.text()).toContain('2 items from org/ds');
        await w.find('[data-confirm]').trigger('click');
        await flushPromises();
        expect(transferObj.mock.calls.map(call => call[0])).toEqual(['a', 'b.jpg']);
        expect(w.vm.progress).toBe(100);
    });
});
