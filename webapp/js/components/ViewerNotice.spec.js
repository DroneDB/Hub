import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import PrimeVue from 'primevue/config';
import { readSource, ruleOf } from '@/specs/cssSource';
import ViewerNotice from './ViewerNotice.vue';

let wrapper;
const open = props => {
    wrapper = mount(ViewerNotice, { props, global: { plugins: [PrimeVue] } });
    return wrapper;
};
afterEach(() => wrapper?.unmount());

describe('ViewerNotice', () => {
    it('shows its text with the severity, announced as a message, and cannot be dismissed by default', () => {
        open({ severity: 'warn', text: 'Detail reduced' });
        const message = wrapper.get('.p-message');
        expect(message.text()).toBe('Detail reduced');
        expect(message.classes()).toContain('p-message-warn');
        expect(message.find('i.fa-triangle-exclamation').exists()).toBe(true);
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
        const source = readSource(__dirname, 'ViewerNotice.vue');
        expect(ruleOf(source, '\n.viewer-notice')).toMatch(/\n\s*pointer-events: none;/);
        expect(ruleOf(source, '\n.viewer-notice :deep(.p-message)')).toMatch(/\n\s*pointer-events: auto;/);
        // ...on the elements the rules are written for
        open({ text: 'x' });
        expect(wrapper.classes()).toContain('viewer-notice');
        expect(wrapper.find('.viewer-notice .p-message').exists()).toBe(true);
    });

    it('has a close button when it can be dismissed, which calls dismiss and not the action', async () => {
        const dismiss = vi.fn();
        const run = vi.fn();
        open({ text: 'Detail reduced', action: { label: 'Back to High', run }, dismiss });
        const close = wrapper.get('button[aria-label="Close"]');
        expect(wrapper.findAll('button').map(b => b.text())).toEqual(['Back to High', '']);
        await close.trigger('click');
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(run).not.toHaveBeenCalled();
    });
});

describe('ViewerNotice and the keyboard focus', () => {
    // A viewer area with the notice over its view, which its own buttons may take away
    const Host = defineComponent({
        components: { ViewerNotice },
        props: { notice: { type: Object, default: null } },
        template: '<div><button class="other">x</button><div class="area"><canvas /><ViewerNotice v-if="notice" v-bind="notice" /></div></div>'
    });
    const host = notice => {
        wrapper = mount(Host, { props: { notice }, global: { plugins: [PrimeVue] }, attachTo: document.body });
    };
    const area = () => wrapper.get('.area').element;
    const goBack = { label: 'Back to High', run: () => wrapper.setProps({ notice: null }) };
    const dismiss = () => wrapper.setProps({ notice: null });

    it.each([['its action', '.viewer-notice-action'], ['its close button', 'button[aria-label="Close"]']])('goes to the viewer area when %s takes the notice away', async (_, selector) => {
        host({ text: 'x', action: goBack, dismiss });
        const button = wrapper.get(selector);
        button.element.focus();
        expect(document.activeElement).toBe(button.element);
        await button.trigger('click');
        await vi.waitFor(() => expect(wrapper.find('.viewer-notice').exists()).toBe(false));
        expect(document.activeElement).toBe(area());
        // A target for the focus, not a stop of the Tab key
        expect(area().getAttribute('tabindex')).toBe('-1');
    });

    it('goes to the viewer area when the notice changes and the button that had it is gone', async () => {
        host({ text: 'x', action: goBack, dismiss });
        wrapper.get('button[aria-label="Close"]').element.focus();
        await wrapper.setProps({ notice: { text: 'y', action: goBack } });
        expect(wrapper.find('button[aria-label="Close"]').exists()).toBe(false);
        expect(document.activeElement).toBe(area());
    });

    it('stays where the user is when the notice goes', async () => {
        host({ text: 'x', action: goBack, dismiss });
        const other = wrapper.get('.other').element;
        other.focus();
        await wrapper.setProps({ notice: null });
        expect(document.activeElement).toBe(other);
    });

    it('stays on no control when the notice goes and none of it had the focus', async () => {
        host({ text: 'x', action: goBack, dismiss });
        document.activeElement?.blur?.();
        await wrapper.setProps({ notice: null });
        expect(document.activeElement).toBe(document.body);
    });
});
