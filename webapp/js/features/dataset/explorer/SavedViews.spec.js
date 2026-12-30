/**
 * The saved views under the folder tree: the "Views" group, one row per view in the order given,
 * opening in a new tab, Copy Link, and Rename / Delete for writers only. Names are text. A writer
 * of a dataset with no view is told how to make one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { h, reactive } from 'vue';
import { routeLocationKey } from 'vue-router';
import { DOCS } from '@/libs/docsLinks';
import * as permissions from '@/libs/datasetPermissions';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

const actualCan = permissions.can;

const m = vi.hoisted(() => ({ copyText: vi.fn(() => Promise.resolve()), success: vi.fn(), error: vi.fn() }));
// The clipboard: copyLinkWithNotice (useCopyText) copies through it
vi.mock('clipboard-copy', () => ({ default: m.copyText }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ success: m.success, error: m.error }) }));

const SavedViews = (await import('./SavedViews.vue')).default;
const { useDatasetSessionStore } = await import('@/stores/datasetSession');

const dataset = { org: 'org', ds: 'ds' };
const views = [
    { uid: 'v_aaaaaaaa', name: 'Alpha' },
    { uid: 'v_bbbbbbbb', name: 'Beta' },
    { uid: 'v_cccccccc', name: '<img src=x onerror=alert(1)>' }
];

// The menu is the page's own ContextMenu; the stub keeps its items to run them
const ContextMenuStub = { props: ['items'], render: () => h('div', { class: 'menu-stub' }) };

// The page the list is on: the root of the dataset, or the folder given
const pageAt = (...folder) => reactive(folder.length
    ? { name: 'DatasetFolder', params: { org: 'org', ds: 'ds', folder } }
    : { name: 'ViewDataset', params: { org: 'org', ds: 'ds' } });

function mountViews(props = {}, route = pageAt()) {
    return mount(SavedViews, {
        props: { views, dataset, permissions: permissionsOfLevel(0), ...props },
        global: { stubs: { ContextMenu: ContextMenuStub }, provide: { [routeLocationKey]: route } }
    });
}

const rows = w => w.findAll('ul[role="group"] button.entry');
const menuItems = w => w.findComponent(ContextMenuStub).props('items');
const visibleLabels = w => menuItems(w).filter(i => i.label && (!i.isVisible || i.isVisible())).map(i => i.label);
const item = (w, label) => menuItems(w).find(i => i.label === label);

// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('SavedViews', () => {
    it('has no Share and no Copy Link for who came by a share link', async () => {
        const w = mountViews();
        await rows(w)[0].trigger('contextmenu');
        expect(visibleLabels(w)).toEqual(['Open', 'Share', 'Copy Link']);
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: false, expiresAt: null } } });
        expect(visibleLabels(w)).toEqual(['Open']);
    });

    it('asks the page to share the view of the row', async () => {
        const w = mountViews();
        await rows(w)[1].trigger('contextmenu');
        item(w, 'Share').click();
        expect(w.emitted('share')).toEqual([[views[1]]]);
    });

    it('tells a writer of a dataset with no view how to make one, and says nothing to a reader nor with views', () => {
        const empty = w => w.find('[data-testid="group-empty"]');
        expect(empty(mountViews({ views: [], permissions: permissionsOfLevel(1) })).text()).toContain('use Save view');
        expect(empty(mountViews({ views: [] })).exists()).toBe(false);
        expect(empty(mountViews({ permissions: permissionsOfLevel(1) })).exists()).toBe(false);
    });

    // The group keeps the class it had before it was a SidebarGroup: the end-to-end tests find the views by it
    it('is the saved-views element of the page', () => {
        const w = mountViews();
        expect(w.classes()).toContain('saved-views');
        expect(w.classes()).toContain('sidebar-group');
        expect(w.find('ul[role="tree"]').attributes('aria-label')).toBe('Saved views');
    });

    // The Views group is a bookmark, not the split of Compare
    it('marks the Views group with a bookmark', () => {
        const w = mountViews();
        const icons = w.find('button.group').findAll('i').map(i => i.classes().join(' '));
        expect(icons).toContain('icon fa-solid fa-bookmark');
        expect(icons.join(' ')).not.toContain('fa-table-columns');
    });

    beforeEach(() => {
        vi.spyOn(window, 'open').mockReturnValue(null);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        m.copyText.mockClear();
        m.success.mockClear();
        m.error.mockClear();
    });

    it('groups the views under "Views" and lists them in the order given', () => {
        const w = mountViews();
        expect(w.find('button.group').text()).toBe('Views');
        expect(rows(w).map(r => r.attributes('title'))).toEqual([
            'Alpha (double-click to open)',
            'Beta (double-click to open)',
            '<img src=x onerror=alert(1)> (double-click to open)'
        ]);
    });

    it('shows a name as text, whatever it contains', () => {
        const w = mountViews();
        expect(w.find('img').exists()).toBe(false);
        expect(rows(w)[2].text()).toBe('<img src=x onerror=alert(1)>');
    });

    it('starts closed, and the heading opens and closes the group', async () => {
        const w = mountViews();
        const heading = w.find('button.group');
        const group = w.find('ul[role="group"]');
        const expectOpen = open => {
            expect((group.attributes('style') ?? '').includes('display: none')).toBe(!open);
            expect(heading.attributes('aria-expanded')).toBe(String(open));
        };
        expectOpen(false);
        await heading.trigger('click');
        expectOpen(true);
        await heading.trigger('click');
        expectOpen(false);
    });

    it('selects on click without opening', async () => {
        const w = mountViews();
        await rows(w)[1].trigger('click');
        expect(rows(w)[1].classes()).toContain('selected');
        expect(window.open).not.toHaveBeenCalled();
    });

    it('opens the saved view in a new tab on double click and on Enter', async () => {
        const w = mountViews();
        await rows(w)[1].trigger('dblclick');
        expect(window.open).toHaveBeenLastCalledWith('/r/org/ds/views/v_bbbbbbbb', '_blank', 'noopener');
        await rows(w)[0].trigger('keydown', { key: 'Enter' });
        expect(window.open).toHaveBeenLastCalledWith('/r/org/ds/views/v_aaaaaaaa', '_blank', 'noopener');
    });

    it('opens the view with the folder on show as the folder to go back to, read when it opens', async () => {
        const route = pageAt('images', '2024');
        const w = mountViews({}, route);
        await rows(w)[1].trigger('dblclick');
        expect(window.open).toHaveBeenLastCalledWith('/r/org/ds/views/v_bbbbbbbb?from=images%2F2024', '_blank', 'noopener');
        await rows(w)[0].trigger('contextmenu');
        item(w, 'Open').click();
        expect(window.open).toHaveBeenLastCalledWith('/r/org/ds/views/v_aaaaaaaa?from=images%2F2024', '_blank', 'noopener');
        route.params.folder = ['flights'];
        await rows(w)[1].trigger('keydown', { key: 'Enter' });
        expect(window.open).toHaveBeenLastCalledWith('/r/org/ds/views/v_bbbbbbbb?from=flights', '_blank', 'noopener');
    });

    it('opens the view the menu was opened on', async () => {
        const w = mountViews();
        await rows(w)[0].trigger('contextmenu');
        item(w, 'Open').click();
        expect(window.open).toHaveBeenCalledWith('/r/org/ds/views/v_aaaaaaaa', '_blank', 'noopener');
    });

    it('copies a link with no folder to go back to, from whatever folder the page is on', async () => {
        const w = mountViews({}, pageAt('images'));
        await rows(w)[1].trigger('contextmenu');
        await item(w, 'Copy Link').click();
        expect(m.copyText).toHaveBeenCalledWith(`${window.location.origin}/r/org/ds/views/v_bbbbbbbb`);
    });

    it('copies the absolute link and says so, naming the view as text', async () => {
        const w = mountViews();
        await rows(w)[1].trigger('contextmenu');
        await item(w, 'Copy Link').click();
        expect(m.copyText).toHaveBeenCalledWith(`${window.location.origin}/r/org/ds/views/v_bbbbbbbb`);
        expect(m.success).toHaveBeenCalledWith('Link copied to the clipboard', { summary: 'Beta' });
    });

    it('says when the link could not be copied', async () => {
        m.copyText.mockRejectedValueOnce(new Error('denied'));
        const w = mountViews();
        await rows(w)[1].trigger('contextmenu');
        await item(w, 'Copy Link').click();
        expect(m.error).toHaveBeenCalledWith('The link could not be copied', { summary: 'Beta' });
    });

    it('offers only Open, Share and Copy Link to a reader', async () => {
        const w = mountViews({ permissions: permissionsOfLevel(0) });
        await rows(w)[0].trigger('contextmenu');
        expect(visibleLabels(w)).toEqual(['Open', 'Share', 'Copy Link']);
    });

    it('offers nothing before a view is chosen', () => {
        expect(visibleLabels(mountViews({ permissions: permissionsOfLevel(1) }))).toEqual([]);
    });

    it('lets a writer rename and delete, asking the page to do it', async () => {
        const w = mountViews({ permissions: permissionsOfLevel(1) });
        await rows(w)[1].trigger('contextmenu');
        expect(visibleLabels(w)).toEqual(['Open', 'Share', 'Copy Link', 'Rename', 'Delete']);
        item(w, 'Rename').click();
        item(w, 'Delete').click();
        expect(w.emitted('rename')[0][0]).toEqual(views[1]);
        expect(w.emitted('delete')[0][0]).toEqual(views[1]);
    });

    it('offers Rename and Delete exactly when the permissions allow an edit of the meta, at each level', async () => {
        for (const level of [0, 1, 2, 3]) {
            const w = mountViews({ permissions: permissionsOfLevel(level) });
            await rows(w)[1].trigger('contextmenu');
            expect(visibleLabels(w), `level ${level}`).toEqual(level === 0 ? ['Open', 'Share', 'Copy Link'] : ['Open', 'Share', 'Copy Link', 'Rename', 'Delete']);
        }
    });

    it('asks for the action of a meta write, not the one of the dataset settings', async () => {
        const asked = [];
        const spy = vi.spyOn(permissions, 'can').mockImplementation((action, p) => { asked.push(action); return actualCan(action, p); });
        const w = mountViews({ permissions: permissionsOfLevel(1) });
        await rows(w)[1].trigger('contextmenu');
        visibleLabels(w);
        spy.mockRestore();
        expect(new Set(asked)).toEqual(new Set(['entry.edit']));
    });

    it('has an (i) button at the right of the heading that opens the dialog about views, for readers and writers', async () => {
        const InfoDialogStub = { name: 'InfoDialog', props: ['id', 'title', 'icon', 'summary', 'sections', 'docsUrl'], template: '<div class="info-stub" />' };
        for (const level of [0, 1]) {
            const w = mount(SavedViews, {
                props: { views, dataset, permissions: permissionsOfLevel(level) },
                global: { stubs: { ContextMenu: ContextMenuStub, InfoDialog: InfoDialogStub }, provide: { [routeLocationKey]: pageAt() } }
            });
            const button = w.find('.group-header [data-testid="group-info"]');
            expect(button.attributes('aria-label')).toBe('About views');
            expect(w.findComponent(InfoDialogStub).exists()).toBe(false);
            await button.trigger('click');
            const dialog = w.findComponent(InfoDialogStub);
            expect(dialog.props('title')).toBe('About views');
            expect(dialog.props('summary')).toContain('A view is a map of this dataset');
            expect(dialog.props('docsUrl')).toBe(DOCS.savedViews);
            expect(dialog.props('sections').length).toBeGreaterThan(0);
            await dialog.vm.$emit('close');
            expect(w.findComponent(InfoDialogStub).exists()).toBe(false);
            // The button is not a row of the group
            expect(rows(w).every(r => r.attributes('data-testid') !== 'group-info')).toBe(true);
        }
    });
});
