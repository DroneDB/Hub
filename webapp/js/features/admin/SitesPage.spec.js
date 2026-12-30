/**
 * The list of sites of an administrator: the three states, a stop that asks first, a start, and an error with Try again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const h = vi.hoisted(() => ({ reg: null }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: new Proxy({}, { get: (_t, key) => h.reg[key] }) }));

const { default: SitesPage } = await import('./SitesPage.vue');

const site = (name, state) => ({ id: name, name, address: `https://${name}.dronedb.app`, customer: name, brandName: name.toUpperCase(), state, changedAt: '2026-12-21T10:00:00Z' });

let sites, wrapper;
beforeEach(() => {
    sites = [site('acme', 'active'), site('terra', 'noRight'), site('pay', 'stopped')];
    h.reg = {
        features: { value: () => null },
        sys: {
            sites: vi.fn(async () => sites.map(s => ({ ...s }))),
            setSiteStopped: vi.fn(async (id, stopped) => { sites.find(s => s.id === id).state = stopped ? 'stopped' : 'active'; })
        }
    };
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

async function render() {
    wrapper = mount(SitesPage, { attachTo: document.body, global: { plugins: [PrimeVue] } });
    await flushPromises();
}
const row = name => wrapper.find(`[data-site="${name}"]`);

describe('SitesPage', () => {
    it('lists each site with its state, stops one after the question and starts it again', async () => {
        await render();
        expect(row('acme').text()).toContain('Open');
        expect(row('terra').text()).toContain('Leads to the main address');
        expect(row('pay').text()).toContain('Stopped');

        await row('acme').find('button[aria-label="Stop acme.dronedb.app"]').trigger('click');
        await flushPromises();
        expect(h.reg.sys.setSiteStopped).not.toHaveBeenCalled();
        document.body.querySelector('[role="dialog"] [data-confirm]').click();
        await flushPromises();
        expect(h.reg.sys.setSiteStopped).toHaveBeenCalledWith('acme', true);
        expect(row('acme').text()).toContain('Stopped');

        await row('acme').find('button[aria-label="Start acme.dronedb.app"]').trigger('click');
        await flushPromises();
        expect(h.reg.sys.setSiteStopped).toHaveBeenLastCalledWith('acme', false);
        expect(row('acme').text()).toContain('Open');
    });

    it('says that there is no site', async () => {
        sites = [];
        await render();
        expect(wrapper.text()).toContain('No site yet');
    });

    it('offers Try again when the list cannot be read', async () => {
        h.reg.sys.sites.mockRejectedValueOnce(new ApiError('Boom', 500));
        await render();
        expect(wrapper.text()).toContain('Boom');
        await wrapper.find('[data-retry]').trigger('click');
        await flushPromises();
        expect(row('acme').exists()).toBe(true);
    });
});
