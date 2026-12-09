/**
 * The build state in the shell: a file that cannot open yet shows its state over the view, with the Build /
 * Rebuild button when the viewer says the user can build, and 'build' when it is clicked.
 */
import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';

vi.mock('vue-router', () => ({ useRoute: () => ({ params: { org: 'o', ds: 'd', encodedPath: '' } }), useRouter: () => ({ replace: vi.fn() }), RouterLink: { template: '<a><slot /></a>' } }));
const ViewerShell = (await import('./ViewerShell.vue')).default;

const notice = (extra = {}) => ({
    status: 'failed', title: 'The build failed', text: 'The build of this file failed. Rebuild it to try again.', percent: null,
    canBuild: true, actionLabel: 'Rebuild', error: '', ...extra
});
const mountShell = build => mount(ViewerShell, { props: { build }, slots: { default: '<canvas />' }, global: { stubs: { RouterLink: true } } });

describe('ViewerShell build state', () => {
    it('shows nothing without a build state', () => {
        expect(mountShell(null).find('.viewer-build').exists()).toBe(false);
    });

    it('shows the title, the text and the Rebuild button, which emits build', async () => {
        const w = mountShell(notice());
        expect(w.find('.viewer-build-title').text()).toBe('The build failed');
        expect(w.find('.viewer-build-text').text()).toContain('Rebuild it to try again');
        const button = w.find('.viewer-build button');
        expect(button.text()).toContain('Rebuild');
        await button.trigger('click');
        expect(w.emitted('build')).toHaveLength(1);
    });

    it('has no button while the build runs or for somebody who cannot build, and spins while it runs', () => {
        const running = mountShell(notice({ status: 'building', title: 'Building… 40 %', canBuild: false }));
        expect(running.find('.viewer-build button').exists()).toBe(false);
        expect(running.find('.viewer-build-icon').classes()).toContain('fa-spin');
        expect(running.find('.viewer-build').attributes('role')).toBe('status');

        expect(mountShell(notice({ canBuild: false })).find('.viewer-build button').exists()).toBe(false);
    });

    // The icons of the tile badges: the clock for a build that waits for its turn, the gear when nothing builds the file
    it('shows the clock, without the spinner, while the build waits for its turn, and the gear for a file never built', () => {
        const queued = mountShell(notice({ status: 'queued', title: 'Queued', canBuild: false })).find('.viewer-build-icon').classes();
        expect(queued).toContain('fa-clock');
        expect(queued).not.toContain('fa-spin');
        expect(mountShell(notice({ status: 'notBuilt', title: 'Not built yet' })).find('.viewer-build-icon').classes()).toContain('fa-gear');
        expect(mountShell(notice()).find('.viewer-build-icon').classes()).toContain('fa-triangle-exclamation');
    });

    it('says why the build could not start', () => {
        expect(mountShell(notice({ error: 'Build already in progress' })).find('.viewer-build-error').text()).toBe('Build already in progress');
    });
});
