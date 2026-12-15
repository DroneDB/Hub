// @ts-check
import { controlButton, iconElement } from './controlButton';

// Makes the id of each menu (aria-controls)
let menuCount = 0;

/**
 * A button of a map control that opens a menu of choices (WAI-ARIA menu button), in plain DOM like the rest of the controls:
 * the button and its menu are in one element, which the control puts in its group and shows or hides. Enter, Space or the
 * down arrow on the button open the menu on its first item, the arrows, Home and End move between the items, Enter and Space
 * on an item choose it, Escape closes it and gives the focus back to the button, and it closes too when the focus leaves it
 * (Tab, a click on another control) or a press lands outside it. The same keys as useMenu, which does it for a Vue template.
 *
 * @param {object} options
 * @param {string} options.label  accessible name of the button, and of the menu
 * @param {string} [options.hint]  how to use it, after the name in the tooltip
 * @param {string} options.icon  glyph of the button (libs/glyphs)
 * @param {readonly { key: string, label: string, icon?: string }[]} options.items
 * @param {(key: string) => void} options.onSelect  runs after the menu closed and the focus went back to the button
 * @returns {{ element: HTMLElement, button: HTMLButtonElement, isOpen: () => boolean, close: () => void }}
 */
export function createControlMenu({ label, hint = '', icon, items, onSelect }) {
    const element = document.createElement('div');
    element.className = 'ol-control-menu';

    const button = controlButton(label, hint, icon);
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');

    const menu = document.createElement('div');
    menu.className = 'ol-control-menu-list';
    menu.id = `ol-control-menu-${++menuCount}`;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    menu.hidden = true;

    const itemButtons = items.map(item => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'ol-control-menu-item';
        el.setAttribute('role', 'menuitem');
        el.tabIndex = -1;
        // The name is the visible text, word for word (every button of a map control has an aria-label)
        el.setAttribute('aria-label', item.label);
        el.dataset.key = item.key;
        if (item.icon) el.appendChild(iconElement(item.icon));
        const text = document.createElement('span');
        text.textContent = item.label;
        el.appendChild(text);
        menu.appendChild(el);
        return el;
    });

    element.appendChild(button);
    element.appendChild(menu);

    const isOpen = () => !menu.hidden;

    /** @param {number} at  index of the item to focus, around the ends */
    const focusItem = at => itemButtons[(at + itemButtons.length) % itemButtons.length]?.focus({ preventScroll: true });
    const focused = () => itemButtons.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));

    /** A press outside the control closes the menu (a click on the map, which takes no focus) */
    const onOutsidePress = (/** @type {Event} */ e) => {
        if (!element.contains(/** @type {Node} */ (e.target))) close();
    };

    function open() {
        if (isOpen()) return;
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        button.setAttribute('aria-controls', menu.id);
        document.addEventListener('pointerdown', onOutsidePress, true);
        focusItem(0);
    }

    /** @param {{ refocus?: boolean }} [options]  refocus: the focus goes back to the button (the menu was closed from inside it) */
    function close({ refocus = false } = {}) {
        if (!isOpen()) return;
        menu.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        button.removeAttribute('aria-controls');
        document.removeEventListener('pointerdown', onOutsidePress, true);
        if (refocus) button.focus({ preventScroll: true });
    }

    /** @param {KeyboardEvent} e */
    function onKey(e) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen()) open();
            else focusItem(focused() < 0 ? (e.key === 'ArrowDown' ? 0 : -1) : focused() + (e.key === 'ArrowDown' ? 1 : -1));
        } else if ((e.key === 'Home' || e.key === 'End') && isOpen()) {
            e.preventDefault();
            e.stopPropagation();
            focusItem(e.key === 'Home' ? 0 : -1);
        } else if (e.key === 'Tab' && isOpen()) {
            // Tab leaves the menu: from an item it would land on the button, still inside the element, so the focus-out
            // below would not close it
            close();
        } else if (e.key === 'Escape' && isOpen()) {
            // The menu takes the key: it does not also cancel what the map is drawing
            e.preventDefault();
            e.stopPropagation();
            close({ refocus: true });
        }
    }

    // lifetime: element (the button, the menu and its items are the control's own, dropped with it)
    button.addEventListener('click', () => (isOpen() ? close() : open()), false);
    button.addEventListener('keydown', onKey, false);
    menu.addEventListener('keydown', onKey, false);
    // A press on an item keeps the focus where it is until the click: a browser that gives a pressed button no focus (Safari)
    // would otherwise take it as the focus leaving the menu, and close it before the click
    menu.addEventListener('mousedown', e => e.preventDefault(), false);
    // The focus left the button and its menu (Tab, or a click on another control)
    element.addEventListener('focusout', e => {
        if (isOpen() && !element.contains(/** @type {Node | null} */ (e.relatedTarget))) close();
    }, false);
    itemButtons.forEach(el => {
        el.addEventListener('click', () => {
            close({ refocus: true });
            onSelect(/** @type {string} */ (el.dataset.key));
        }, false);
    });

    return { element, button, isOpen, close };
}
