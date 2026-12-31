/**
 * The Branding page: what it shows for the plan and the trial, what Save sends and in which order, the refusals at their
 * fields and of an old version, and the question before the custom subdomain changes. The Registry is a fake that keeps
 * one brand.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const h = vi.hoisted(() => ({ auth: null, reg: null, prepared: null, features: {} }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: new Proxy({}, { get: (_t, key) => h.reg[key] }) }));
vi.mock('@/stores/auth', () => ({ useAuthStore: () => h.auth }));
vi.mock('@/libs/logoImage', async importOriginal => ({
    ...(await importOriginal()),
    prepareLogoFor: vi.fn(async file => ({ file })),
    prepareMailLogo: vi.fn(async () => new File(['m'], 'logo-mail.png', { type: 'image/png' }))
}));
vi.mock('vue-router', () => ({
    useRoute: () => ({ path: '/branding' }),
    useRouter: () => ({}),
    onBeforeRouteLeave: () => {},
    onBeforeRouteUpdate: () => {}
}));

const { default: BrandingPage } = await import('./BrandingPage.vue');

const PLAN = { branding: true, subdomain: true, trial: false, poweredBy: false };
const BRAND = {
    name: 'Acme', accentColor: '#0f766e', version: 3, logoUrl: '/brands/a/logo?v=3', logoDarkUrl: null, iconUrl: null, logoMailUrl: null,
    plan: PLAN, subdomain: null, baseDomain: 'dronedb.app'
};
const NEW = { ...BRAND, name: null, accentColor: null, version: 0, logoUrl: null };
const SITE = { name: 'acme', address: 'https://acme.dronedb.app', state: 'active' };

let stored, calls, wrapper;
function registry(brand) {
    stored = brand;
    calls = [];
    const record = (name, change) => vi.fn(async (...args) => {
        calls.push([name, ...args.filter(a => !(a instanceof Blob))]);
        return change?.(...args);
    });
    return {
        features: { value: name => h.features[name] ?? null },
        brand: {
            get: vi.fn(async () => ({ ...stored })),
            save: record('save', ({ name, accentColor }) => { stored = { ...stored, name, accentColor, version: stored.version + 1 }; }),
            uploadFile: record('upload', kind => { if (kind === 'logo') stored = { ...stored, logoUrl: '/brands/a/logo?v=9' }; }),
            deleteFile: record('delete'),
            setSubdomain: record('subdomain', name => {
                stored = { ...stored, subdomain: { ...SITE, name, address: `https://${name}.dronedb.app` } };
                return { ...stored };
            }),
            removeSubdomain: record('removeSubdomain', () => { stored = { ...stored, subdomain: null }; })
        }
    };
}

async function render(brand = BRAND, account = {}) {
    h.reg = registry(brand);
    h.auth = {
        account: { service: true, branding: true, ownsOrganizations: true, ...account },
        feature: name => (name === 'branding' ? true : null),
        refreshAccount: vi.fn()
    };
    wrapper = mount(BrandingPage, { attachTo: document.body, global: { plugins: [PrimeVue, createPinia()], stubs: { RouterLink: true } } });
    await flushPromises();
    return wrapper;
}

const find = selector => wrapper.find(selector);
const button = label => wrapper.findAll('button').find(b => b.text() === label);
const dialogButton = selector => document.body.querySelector(`[role="dialog"] ${selector}`);
async function press(target) {
    await target.trigger('click');
    await flushPromises();
}
async function choose(label, file) {
    const input = find(`input[aria-label="${label} file"]`);
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    await flushPromises();
}
/** Whether the name, the colour (typed, picked) and the files take no change. */
const locks = () => [
    find('#brand-name').attributes('readonly'), find('.brand-hex').attributes('readonly'),
    find('.color-swatch').attributes('disabled'), find('.color-picker-custom').attributes('disabled'),
    find('button[aria-label="Remove logo"]').attributes('disabled')
].map(value => value !== undefined);
const LOCKED = Array(5).fill(true);
const OPEN = Array(5).fill(false);
const png = () => new File(['x'], 'logo.png', { type: 'image/png' });

beforeEach(() => {
    h.features = { siteDomain: 'dronedb.app' };
    URL.createObjectURL = vi.fn(() => 'blob:chosen');
    URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('what the page shows', () => {
    it('explains branding, and reads no brand, when the plan has none', async () => {
        await render(BRAND, { branding: false });
        expect(find('.plan-feature').text()).toContain('Your plan does not include this. What you get depends on the plan.');
        expect(find('.plan-feature').text()).toContain('Your custom subdomain, such as your-name.dronedb.app.');
        expect(h.reg.brand.get).not.toHaveBeenCalled();
        expect(find('#brand-name').exists()).toBe(false);
    });

    it('says during a trial that others see the brand after the first payment, and takes no subdomain', async () => {
        await render({ ...BRAND, plan: { ...PLAN, trial: true } });
        expect(find('[data-trial]').text()).toContain('Shown to others after your first payment');
        expect(find('[data-blocked]').text()).toBe('Available after your first payment.');
        expect(find('#brand-subdomain-name').attributes('disabled')).toBeDefined();
        expect(find('.brand-page').exists()).toBe(true);
    });

    it('waits for a name and a logo before it draws the preview or takes a subdomain', async () => {
        await render(NEW);
        expect(find('[data-empty]').exists()).toBe(true);
        expect(find('[data-blocked]').text()).toBe('Save a name and a logo first.');
    });
});

describe('Save', () => {
    it('refuses a first brand without a name and a logo, at their fields, with no request', async () => {
        await render(NEW);
        await find('#brand-name').setValue('   ');
        await find('form[aria-label="Brand"]').trigger('submit');
        await flushPromises();
        await find('#brand-name').setValue('Acme');
        await press(find('[data-save]'));
        expect(wrapper.text()).toContain('Choose a logo.');
        expect(calls).toEqual([]);
    });

    it('sends the name and colour first, then the files, the logo with its PNG for e-mails', async () => {
        await render(NEW);
        await find('#brand-name').setValue(' Acme ');
        await choose('Logo', png());
        expect(find('.brand-page img').attributes('src')).toBe('blob:chosen');
        await press(find('[data-save]'));
        expect(calls).toEqual([
            ['save', { name: 'Acme', accentColor: '#0f766e', version: 0 }],
            ['upload', 'logo'],
            ['upload', 'logo-mail']
        ]);
        expect(find('[data-save]').attributes('aria-disabled')).toBe('true');
    });

    it('keeps a refused file in the draft, with the reason at its field', async () => {
        await render();
        h.reg.brand.uploadFile.mockRejectedValueOnce(new ApiError('The file is over 256 KB', 413));
        await choose('Icon', png());
        await press(find('[data-save]'));
        expect(wrapper.text()).toContain('The file is over 256 KB');
        expect(find('[data-save]').attributes('aria-disabled')).toBeUndefined();
    });

    it('stops at an old version and offers Reload, which brings the brand of now', async () => {
        await render();
        h.reg.brand.save.mockRejectedValueOnce(new ApiError('Changed', 409, { code: 'oldVersion' }));
        await find('#brand-name').setValue('Mine');
        await choose('Icon', png());
        await press(find('[data-save]'));
        expect(h.reg.brand.uploadFile).not.toHaveBeenCalled();
        stored = { ...BRAND, name: 'Theirs', version: 4 };
        await press(find('[data-reload]'));
        expect(find('#brand-name').element.value).toBe('Theirs');
        expect(find('[data-conflict]').exists()).toBe(false);
    });

    it('takes no change of the name and the colour while it runs, which its answer would overwrite', async () => {
        await render();
        let answer;
        h.reg.brand.save.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        await find('#brand-name').setValue('Mine');
        expect(locks()).toEqual(OPEN);
        await press(find('[data-save]'));
        expect(locks()).toEqual(LOCKED);
        answer();
        await flushPromises();
        expect(locks()).toEqual(OPEN);
    });

    it('does not remove the logo while a subdomain is set, and says why at the field', async () => {
        await render({ ...BRAND, subdomain: SITE });
        await press(wrapper.find('button[aria-label="Remove logo"]'));
        expect(wrapper.text()).toContain('Remove your custom subdomain first. A site needs a logo.');
        expect(calls).toEqual([]);
    });
});

describe('the custom subdomain', () => {
    it('sets a first name at once, and says at the field why one is not taken', async () => {
        await render();
        await find('#brand-subdomain-name').setValue('-acme');
        await press(button('Save name'));
        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
        expect(find('#brand-subdomain-error').exists()).toBe(true);
        expect(calls).toEqual([]);

        h.reg.brand.setSubdomain.mockRejectedValueOnce(new ApiError('Refused', 409, { code: 'nameNotAvailable' }));
        await find('#brand-subdomain-name').setValue('hub');
        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
        expect(find('#brand-subdomain-error').text()).toBe('This name is not available. Try another one.');

        await find('#brand-subdomain-name').setValue(' Acme ');
        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
        expect(calls).toEqual([['subdomain', 'acme']]);
        expect(find('[data-state="active"] a').attributes('href')).toBe(SITE.address);
    });

    it('asks before a change, warning that the old addresses stop, and sends it only after the yes', async () => {
        await render({ ...BRAND, subdomain: SITE });
        await find('#brand-subdomain-name').setValue('acme-surveys');
        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
        const question = document.body.querySelector('[role="dialog"]').textContent;
        expect(question).toContain('acme-surveys.dronedb.app');
        expect(question).toContain('open invitations, and connections from QGIS and other programs');
        dialogButton('[data-cancel]').click();
        await flushPromises();
        expect(calls).toEqual([]);

        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
        dialogButton('[data-confirm]').click();
        await flushPromises();
        expect(calls).toEqual([['subdomain', 'acme-surveys']]);
    });
});

describe('the custom subdomain, changed on the site itself', () => {
    const dialogText = () => document.body.querySelector('[role="dialog"]')?.textContent ?? '';
    const answer = async selector => {
        dialogButton(selector).click();
        await flushPromises();
    };
    const change = async name => {
        await find('#brand-subdomain-name').setValue(name);
        await find('.brand-subdomain form').trigger('submit');
        await flushPromises();
    };
    const remove = () => press(find('button[aria-label="Remove your custom subdomain"]'));
    /** Whether the browser would ask before the page goes. */
    const holdsPage = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    let went;
    beforeEach(async () => {
        h.features = { siteDomain: 'dronedb.app', site: { id: 'a', name: 'Acme' }, mainAddress: 'https://hub.dronedb.app' };
        went = [];
        vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign: to => went.push([to, holdsPage()]) });
        await render({ ...BRAND, subdomain: SITE });
    });

    it.each([
        ['the new address after a change', () => change('acme-surveys'), 'acme-surveys.dronedb.app', ['subdomain', 'acme-surveys']],
        ['the main address after a removal', remove, 'hub.dronedb.app', ['removeSubdomain']]
    ])('goes on at %s, and says before that a new sign-in is needed there', async (_label, act, host, call) => {
        await act();
        expect(dialogText()).toContain(`opens at ${host}, where you must sign in again`);
        expect(went).toEqual([]);
        await answer('[data-confirm]');
        expect(calls).toEqual([call]);
        expect(went).toEqual([[`https://${host}/branding`, false]]);
        // The old address answers nothing any more, and nothing typed now would be kept
        expect(locks()).toEqual(LOCKED);
        expect(h.reg.brand.get).toHaveBeenCalledTimes(1);
    });

    it('takes no change of the brand while the request runs', async () => {
        let done;
        h.reg.brand.removeSubdomain.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
        await remove();
        expect(locks()).toEqual(OPEN);
        await answer('[data-confirm]');
        expect(locks()).toEqual(LOCKED);
        expect(went).toEqual([]);
        done();
        await flushPromises();
        expect(went).toHaveLength(1);
    });

    it('stays, with the reason, when the change is refused', async () => {
        h.reg.brand.setSubdomain.mockRejectedValueOnce(new ApiError('Refused', 409, { code: 'nameNotAvailable' }));
        await change('hub');
        await answer('[data-confirm]');
        expect(locks()).toEqual(OPEN);
        expect(find('#brand-subdomain-error').text()).toBe('This name is not available. Try another one.');
        expect(went).toEqual([]);
    });

    it('asks about changes that are not saved first: Cancel stops there, Discard goes on and nothing holds the page', async () => {
        await find('#brand-name').setValue('Mine');
        expect(holdsPage()).toBe(true);
        await remove();
        expect(dialogText()).toContain('unsaved changes');
        await answer('[data-cancel]');
        expect(dialogText()).toBe('');
        expect(calls).toEqual([]);

        await remove();
        [...document.body.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Discard').click();
        await flushPromises();
        expect(dialogText()).toContain('Remove acme.dronedb.app?');
        await answer('[data-confirm]');
        expect(calls).toEqual([['removeSubdomain']]);
        expect(went).toEqual([['https://hub.dronedb.app/branding', false]]);
    });
});
