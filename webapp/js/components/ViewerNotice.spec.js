import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ViewerNotice from './ViewerNotice.vue';

let wrapper;
const open = props => {
    wrapper = mount(ViewerNotice, { props, global: { plugins: [PrimeVue] } });
    return wrapper;
};
afterEach(() => wrapper?.unmount());

describe('ViewerNotice', () => {
    it('shows its text with the severity, announced as a message, and cannot be dismissed', () => {
        open({ severity: 'warn', text: 'Detail reduced' });
        const message = wrapper.get('.p-message');
        expect(message.text()).toBe('Detail reduced');
        expect(message.classes()).toContain('p-message-warn');
        expect(message.attributes('role')).toBe('alert');
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it.each(['info', 'error'])('has the %s severity', severity => {
        open({ severity, text: 'x' });
        expect(wrapper.get('.p-message').classes()).toContain(`p-message-${severity}`);
    });

    it('has one action that runs when it is clicked', async () => {
        const run = vi.fn();
        open({ text: 'Restored', action: { label: 'Back to High', run } });
        const buttons = wrapper.findAll('button');
        expect(buttons).toHaveLength(1);
        expect(buttons[0].text()).toBe('Back to High');
        await buttons[0].trigger('click');
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('lets the view under it take the mouse: only the message takes the pointer', () => {
        // The rule is the component's own CSS; this guards that the wrapper holds the message it is written for
        open({ text: 'x' });
        expect(wrapper.classes()).toContain('viewer-notice');
        expect(wrapper.find('.viewer-notice .p-message').exists()).toBe(true);
    });
});
