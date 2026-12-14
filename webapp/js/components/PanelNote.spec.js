import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { severityIcon } from '@/libs/severityIcons';
import PanelNote from './PanelNote.vue';

const open = (options = {}) => mount(PanelNote, { slots: { default: 'No piles found' }, ...options });

describe('PanelNote', () => {
    it.each(['info', 'warn', 'error'])('has the icon a message box has for %s, kept from the screen readers', severity => {
        const wrapper = open({ props: { severity } });
        const icons = wrapper.findAll('i');
        expect(icons).toHaveLength(1);
        expect(icons[0].classes()).toEqual(severityIcon(severity).split(' '));
        expect(icons[0].element.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(wrapper.classes()).toContain(`panel-note--${severity}`);
        expect(wrapper.text()).toBe('No piles found');
    });

    it('takes the role, the class and the test id of its host', () => {
        const wrapper = open({ attrs: { role: 'status', class: 'section', 'data-testid': 'empty' } });
        expect(wrapper.attributes('role')).toBe('status');
        expect(wrapper.attributes('data-testid')).toBe('empty');
        expect(wrapper.classes()).toContain('section');
    });

    it('has the button of the host beside the text, not in it', () => {
        const wrapper = open({ slots: { default: 'Failed', action: '<button>Clear</button>' } });
        expect(wrapper.get('.panel-note-text').text()).toBe('Failed');
        expect(wrapper.get('button').element.parentElement).toBe(wrapper.element);
    });
});
