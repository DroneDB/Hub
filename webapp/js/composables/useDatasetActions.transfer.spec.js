/**
 * Sending files to another dataset from the dataset page: one copy; the files stay in the list unless the dialog
 * deleted the source, and a source that was gone refreshes the list and says why.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import { useDatasetActions } from './useDatasetActions';
import { SOURCE_GONE_NOTICE } from '@/libs/dataset/transferMode';

const notify = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));

// The page's other dialogs are not under test (the settings dialog imports an image of the build)
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

const files = [{ entry: { path: 'a.jpg' } }, { entry: { path: 'b.jpg' } }];

beforeEach(() => Object.values(notify).forEach(fn => fn.mockClear()));

function openTransfer(selected = files) {
    const listing = { removed: vi.fn() };
    const dialogs = { open: vi.fn() };
    const refresh = vi.fn();
    const actions = useDatasetActions({
        dataset: { org: 'org', ds: 'ds' }, listing, dialogs, busy: ref(false), canWrite: ref(true),
        route: { org: 'org', ds: 'ds' }, openItem: vi.fn(), refresh
    });
    actions.transfer(selected);
    return { props: dialogs.open.mock.calls[0]?.[1], listing, refresh, dialogs };
}

describe('the copy of the dataset page', () => {
    it('opens the dialog for the files of the source dataset, with no mode: the dialog decides what happens to the source', () => {
        const { props } = openTransfer();
        expect(props.files).toBe(files);
        expect(props.sourceOrg).toBe('org');
        expect(props.sourceDs).toBe('ds');
        expect(props).not.toHaveProperty('keepSource');
    });

    it('keeps the files in the list when the source was kept', () => {
        const { props, listing } = openTransfer();
        props.onClose('transferred', files, true);
        expect(listing.removed).not.toHaveBeenCalled();
        expect(notify.success).toHaveBeenCalledWith('2 items copied successfully', { summary: 'Copy Complete' });
    });

    it('drops the files from the list and says the source was deleted when it was', () => {
        const { props, listing } = openTransfer();
        props.onClose('transferred', files, false);
        expect(listing.removed).toHaveBeenCalledWith(['a.jpg', 'b.jpg']);
        expect(notify.success).toHaveBeenCalledWith('2 items copied, source deleted successfully', { summary: 'Copy Complete, Source Deleted' });
    });

    it('drops from the list only the files that went when the copy failed part-way', () => {
        const { props, listing } = openTransfer();
        props.onClose('transferred', [files[0]], false);
        expect(listing.removed).toHaveBeenCalledWith(['a.jpg']);
        expect(notify.success).toHaveBeenCalledWith('1 item copied, source deleted successfully', { summary: 'Copy Complete, Source Deleted' });
    });

    it('says nothing and does nothing when the dialog closes with nothing sent', () => {
        const { props, listing, refresh } = openTransfer();
        props.onClose('close', [], true);
        expect(notify.success).not.toHaveBeenCalled();
        expect(notify.warn).not.toHaveBeenCalled();
        expect(listing.removed).not.toHaveBeenCalled();
        expect(refresh).not.toHaveBeenCalled();
    });

    it('explains a source that was gone in plain words and reads the folder again', () => {
        const { props, listing, refresh } = openTransfer();
        props.onClose('stale', [], true);
        expect(notify.warn).toHaveBeenCalledWith(SOURCE_GONE_NOTICE, { summary: 'Copy' });
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(listing.removed).not.toHaveBeenCalled();
        expect(notify.success).not.toHaveBeenCalled();
    });

    it('still reports what went before the source was found gone', () => {
        const { props, listing, refresh } = openTransfer();
        props.onClose('stale', [files[0]], false);
        expect(listing.removed).toHaveBeenCalledWith(['a.jpg']);
        expect(notify.success).toHaveBeenCalledWith('1 item copied, source deleted successfully', { summary: 'Copy Complete, Source Deleted' });
        expect(notify.warn).toHaveBeenCalledWith(SOURCE_GONE_NOTICE, { summary: 'Copy' });
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('opens no dialog with no file', () => {
        expect(openTransfer([]).props).toBeUndefined();
    });
});
