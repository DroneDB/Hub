/**
 * The button of a map control that opens a menu: the keyboard of a menu button, and the ways it closes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createControlMenu } from './controlMenu';

const ITEMS = [{ key: 'a', label: 'Alpha' }, { key: 'b', label: 'Beta' }, { key: 'c', label: 'Gamma' }];

let menu;
let onSelect;
let outside;

const key = (target, name) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const items = () => [...menu.element.querySelectorAll('[role="menuitem"]')];
const list = () => menu.element.querySelector('[role="menu"]');

beforeEach(() => {
    onSelect = vi.fn();
    menu = createControlMenu({ label: 'Export', icon: 'fa-solid fa-file-export', items: ITEMS, onSelect });
    outside = document.createElement('button');
    document.body.append(menu.element, outside);
});
afterEach(() => {
    menu.close();
    menu.element.remove();
    outside.remove();
});

describe('createControlMenu', () => {
    it('is a menu button with a name: closed, then open on its first item', () => {
        expect(menu.button.getAttribute('aria-label')).toBe('Export');
        expect(menu.button.getAttribute('aria-haspopup')).toBe('menu');
        expect(menu.button.getAttribute('aria-expanded')).toBe('false');
        expect(list().hidden).toBe(true);
        expect(list().getAttribute('aria-label')).toBe('Export');
        menu.button.click();
        expect(menu.button.getAttribute('aria-expanded')).toBe('true');
        expect(menu.button.getAttribute('aria-controls')).toBe(list().id);
        expect(list().hidden).toBe(false);
        expect(document.activeElement).toBe(items()[0]);
        expect(items().map(i => i.textContent)).toEqual(['Alpha', 'Beta', 'Gamma']);
    });

    it('opens with the down arrow, moves with the arrows around the ends, Home and End, and chooses with a click on an item', () => {
        key(menu.button, 'ArrowDown');
        expect(menu.isOpen()).toBe(true);
        key(items()[0], 'ArrowDown');
        expect(document.activeElement).toBe(items()[1]);
        key(items()[1], 'ArrowUp');
        key(items()[0], 'ArrowUp');
        expect(document.activeElement).toBe(items()[2]);
        key(items()[2], 'ArrowDown');
        expect(document.activeElement).toBe(items()[0]);
        key(items()[0], 'End');
        expect(document.activeElement).toBe(items()[2]);
        key(items()[2], 'Home');
        expect(document.activeElement).toBe(items()[0]);
        items()[1].click();
        expect(onSelect).toHaveBeenCalledWith('b');
        expect(menu.isOpen()).toBe(false);
        expect(document.activeElement).toBe(menu.button);
    });

    it('closes with Escape and gives the focus back to the button, without the key reaching the map', () => {
        const reached = vi.fn();
        document.addEventListener('keydown', reached);
        try {
            menu.button.click();
            key(items()[0], 'Escape');
            expect(menu.isOpen()).toBe(false);
            expect(document.activeElement).toBe(menu.button);
            expect(reached).not.toHaveBeenCalled();
            // Closed, the key is not the menu's
            key(menu.button, 'Escape');
            expect(reached).toHaveBeenCalledTimes(1);
        } finally {
            document.removeEventListener('keydown', reached);
        }
    });

    it('closes when the focus leaves it or a press lands outside, and not for one inside', () => {
        menu.button.click();
        menu.element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: items()[1] }));
        expect(menu.isOpen()).toBe(true);
        list().dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(menu.isOpen()).toBe(true);
        outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(menu.isOpen()).toBe(false);

        menu.button.click();
        menu.element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
        expect(menu.isOpen()).toBe(false);

        menu.button.click();
        key(items()[0], 'Tab');
        expect(menu.isOpen()).toBe(false);
        // A press outside no longer matters once it is closed
        expect(() => outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))).not.toThrow();
    });

    it('toggles with its button, and tells nothing for a close that was not a choice', () => {
        menu.button.click();
        menu.button.click();
        expect(menu.isOpen()).toBe(false);
        expect(onSelect).not.toHaveBeenCalled();
    });
});
