import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { severityIcon } from '@/libs/severityIcons';
import MessageBox from './MessageBox.vue';

// The real transition: PrimeVue gives what the host passes to the transition, which hands it on to the box
const open = (attrs = {}, text = 'Saved') =>
    mount(MessageBox, { attrs, slots: { default: text }, global: { plugins: [PrimeVue], stubs: { transition: false } } });
const iconsOf = wrapper => wrapper.findAll('i');

describe('MessageBox', () => {
    it.each(['info', 'success', 'warn', 'error', 'secondary'])('has one icon, the one of its severity (%s), and the text', severity => {
        const wrapper = open({ severity });
        expect(wrapper.get('.p-message').classes()).toContain(`p-message-${severity}`);
        expect(iconsOf(wrapper)).toHaveLength(1);
        expect(iconsOf(wrapper)[0].classes()).toEqual(expect.arrayContaining(severityIcon(severity).split(' ')));
        expect(wrapper.text()).toBe('Saved');
    });

    it('is an info box without a severity, and cannot be closed', () => {
        const wrapper = open();
        expect(wrapper.get('.p-message').classes()).toContain('p-message-info');
        expect(wrapper.find('button').exists()).toBe(false);
    });

    it('keeps the icon from the screen readers: the text says it', () => {
        expect(iconsOf(open({ severity: 'warn' }))[0].element.closest('[aria-hidden="true"]')).not.toBeNull();
    });

    it('takes another icon in place of the one of its severity', () => {
        const wrapper = open({ severity: 'warn', icon: 'fa-solid fa-ban' });
        expect(iconsOf(wrapper)).toHaveLength(1);
        expect(iconsOf(wrapper)[0].classes()).toContain('fa-ban');
        expect(iconsOf(wrapper)[0].classes()).not.toContain('fa-triangle-exclamation');
    });

    it('gives the box what the host passes: class, role, test id, size', () => {
        const box = open({ class: 'mb-3 form-error', role: 'status', 'data-testid': 'box', size: 'small' }).get('.p-message');
        expect(box.classes()).toEqual(expect.arrayContaining(['mb-3', 'form-error', 'p-message-sm']));
        expect(box.attributes('role')).toBe('status');
        expect(box.attributes('data-testid')).toBe('box');
    });

    it('is closed with its button when the host makes it closable, and tells the host once', async () => {
        const onClose = vi.fn();
        await open({ closable: true, onClose }).get('button').trigger('click');
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
