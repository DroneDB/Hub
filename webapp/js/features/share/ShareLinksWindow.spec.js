/**
 * The Share links window: its states, what it copies, what it offers for a dataset that is not Private, and the delete.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { formatDateTime } from '@/libs/format';

const h = vi.hoisted(() => ({ notify: { success: vi.fn(), error: vi.fn() }, copy: vi.fn(() => Promise.resolve()) }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => h.notify }));
vi.mock('clipboard-copy', () => ({ default: h.copy }));

const { default: ShareLinksWindow } = await import('./ShareLinksWindow.vue');

const WindowStub = { props: ['title'], template: '<div class="window-stub"><h2>{{ title }}</h2><slot /><slot name="footer" /></div>' };
const link = (id, more = {}) => ({ id, token: `tok-${id}`, name: null, hasPassword: false, hideDownloads: false, expiresAt: null, state: 'active', createdAt: '2027-01-02T10:00:00Z', version: 1, ...more });

let wrapper;
let dataset;
async function open(props = {}) {
    wrapper = mount(ShareLinksWindow, {
        props: { dataset, ...props },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
    });
    await flushPromises();
}
const rows = () => wrapper.findAll('[data-testid="share-link"]');
const create = () => wrapper.find('[data-testid="share-link-create"]');
const button = text => [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === text);

beforeEach(() => {
    h.copy.mockClear();
    dataset = {
        getVisibility: vi.fn(() => Promise.resolve(0)),
        getShareLinks: vi.fn(() => Promise.resolve([link('a', { name: 'Acme' }), link('b', { state: 'ended', expiresAt: '2027-01-03T10:00:00Z' })])),
        deleteShareLink: vi.fn(() => Promise.resolve())
    };
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});

describe('ShareLinksWindow', () => {
    it('lists every link, one without a name by when it was made', async () => {
        await open();
        expect(rows().map(r => r.find('.link-label').text())).toEqual(['Acme', `Link created on ${formatDateTime('2027-01-02T10:00:00Z')}`]);
        expect(rows().map(r => r.find('.p-tag').text())).toEqual(['Active', 'Ended']);
        expect(create().attributes('disabled')).toBeUndefined();
    });

    it.each([
        ['the dataset', null, '/s/tok-a'],
        ['the item of the Share window', { kind: 'view', name: 'North', address: '/r/o/d/views/v_1' }, '/s/tok-a/views/v_1']
    ])('copies the address of %s', async (_, item, expected) => {
        await open({ item });
        await rows()[0].findAll('button').find(b => b.text() === 'Copy').trigger('click');
        expect(h.copy).toHaveBeenCalledWith(`${window.location.origin}${expected}`);
    });

    it('lists the links of a dataset that is not Private, and creates none', async () => {
        dataset.getVisibility.mockResolvedValue(1);
        await open();
        expect(rows()).toHaveLength(2);
        expect(create().attributes('disabled')).toBeDefined();
        const note = wrapper.find('[data-testid="share-links-not-private"]');
        expect(create().attributes('aria-describedby')).toBe(note.attributes('id'));
    });

    it('says why the links cannot be read, and reads them again on Try again', async () => {
        dataset.getShareLinks.mockRejectedValueOnce(new Error('No answer'));
        await open();
        expect(wrapper.text()).toContain('No answer');
        expect(wrapper.find('.empty-state').exists()).toBe(false);
        button('Try again').click();
        await flushPromises();
        expect(rows()).toHaveLength(2);
    });

    it('shows an empty state for a dataset with no link', async () => {
        dataset.getShareLinks.mockResolvedValue([]);
        await open();
        expect(wrapper.find('.empty-state').exists()).toBe(true);
    });

    it('asks before it deletes a link, and then reads the links again', async () => {
        await open();
        const remove = () => rows()[0].findAll('button').find(b => b.text() === 'Delete').trigger('click');
        await remove();
        await flushPromises();
        expect(document.body.textContent).toContain('lose access at once');
        button('Cancel').click();
        await flushPromises();
        expect(dataset.deleteShareLink).not.toHaveBeenCalled();

        dataset.getShareLinks.mockResolvedValue([]);
        await remove();
        await flushPromises();
        // The buttons of the question, after those of the rows
        [...document.body.querySelectorAll('button[data-confirm]')].at(-1).click();
        await flushPromises();
        expect(dataset.deleteShareLink).toHaveBeenCalledWith('a');
        expect(rows()).toHaveLength(0);
    });
});
