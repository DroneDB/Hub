/**
 * The tooltip that says why an action is off: shown by the pointer, by the keyboard and by a tap, where the
 * browser's title is late or does not come.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { HIDE_DELAY_MS, SHOW_DELAY_MS, tooltipPosition, vReasonTooltip } from './reasonTooltip';

const tip = () => document.querySelector('.ddb-tooltip--reason');
const pointer = (type, pointerType = 'mouse') => new PointerEvent(type, { pointerType });

let wrapper, keyboard;
const mountTwo = () => mount({
    directives: { reasonTooltip: vReasonTooltip },
    props: { a: { type: String, default: 'Why A' } },
    template: '<div><button id="a" v-reason-tooltip="a">A</button><button id="b" v-reason-tooltip="\'Why B\'">B</button><button id="c" v-reason-tooltip="\'\'">C</button></div>'
}, { attachTo: document.body });
const el = id => wrapper.find(`#${id}`).element;

beforeEach(() => {
    vi.useFakeTimers();
    keyboard = true;
    // The test DOM does not know how the focus came
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (selector) {
        return selector === ':focus-visible' ? keyboard && document.activeElement === this : matches.call(this, selector);
    });
    wrapper = mountTwo();
});
afterEach(() => {
    wrapper.unmount();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('the pointer', () => {
    it('shows it after a short delay, and it goes when the pointer leaves', () => {
        el('a').dispatchEvent(pointer('pointerenter'));
        vi.advanceTimersByTime(SHOW_DELAY_MS - 1);
        expect(tip()).toBeNull();
        vi.advanceTimersByTime(1);
        expect(tip().textContent).toBe('Why A');
        // The element's description says it to a screen reader
        expect(tip().getAttribute('aria-hidden')).toBe('true');
        el('a').dispatchEvent(pointer('pointerleave'));
        vi.advanceTimersByTime(HIDE_DELAY_MS);
        expect(tip()).toBeNull();
    });

    it('shows nothing when it only crosses the element', () => {
        el('a').dispatchEvent(pointer('pointerenter'));
        el('a').dispatchEvent(pointer('pointerleave'));
        vi.runAllTimers();
        expect(tip()).toBeNull();
    });

    it('can go onto the tooltip', () => {
        el('a').dispatchEvent(pointer('pointerenter'));
        vi.advanceTimersByTime(SHOW_DELAY_MS);
        el('a').dispatchEvent(pointer('pointerleave'));
        tip().dispatchEvent(pointer('pointerenter'));
        vi.runAllTimers();
        expect(tip()).not.toBeNull();
        tip().dispatchEvent(pointer('pointerleave'));
        vi.runAllTimers();
        expect(tip()).toBeNull();
    });

    it('goes from one to the next without a wait, and leaves none behind', () => {
        el('a').dispatchEvent(pointer('pointerenter'));
        vi.advanceTimersByTime(SHOW_DELAY_MS);
        el('a').dispatchEvent(pointer('pointerleave'));
        el('b').dispatchEvent(pointer('pointerenter'));
        expect(document.querySelectorAll('.ddb-tooltip--reason')).toHaveLength(1);
        expect(tip().textContent).toBe('Why B');
        el('b').dispatchEvent(pointer('pointerleave'));
        vi.runAllTimers();
        expect(tip()).toBeNull();
    });
});

describe('the keyboard', () => {
    it('shows it at once on focus, keeps it when the pointer passes, and it goes with the focus', () => {
        el('a').focus();
        expect(tip().textContent).toBe('Why A');
        el('a').dispatchEvent(pointer('pointerenter'));
        el('a').dispatchEvent(pointer('pointerleave'));
        vi.runAllTimers();
        expect(tip()).not.toBeNull();
        el('b').focus();
        expect(tip().textContent).toBe('Why B');
        el('b').blur();
        expect(tip()).toBeNull();
    });

    it('takes Escape for itself: the dialog around the element stays open', () => {
        const outer = vi.fn();
        wrapper.element.addEventListener('keydown', outer);
        el('a').focus();
        expect(el('a').hasAttribute('data-owns-escape')).toBe(true);
        const escape = () => el('a').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        escape();
        expect(tip()).toBeNull();
        expect(outer).not.toHaveBeenCalled();
        expect(el('a').hasAttribute('data-owns-escape')).toBe(false);
        // The next one is the dialog's
        escape();
        expect(outer).toHaveBeenCalledTimes(1);
    });
});

describe('a touch screen', () => {
    it('shows it on a tap, until a press elsewhere', () => {
        keyboard = false;
        el('a').dispatchEvent(pointer('pointerenter', 'touch'));
        el('a').dispatchEvent(pointer('pointerleave', 'touch'));
        el('a').click();
        vi.runAllTimers();
        expect(tip().textContent).toBe('Why A');
        tip().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        expect(tip()).not.toBeNull();
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        expect(tip()).toBeNull();
    });
});

describe('scrolling', () => {
    it('takes it away, but not while the keyboard focus shows it (the focus scrolls into view)', () => {
        el('a').focus();
        window.dispatchEvent(new Event('scroll'));
        expect(tip()).not.toBeNull();
        keyboard = false;
        window.dispatchEvent(new Event('scroll'));
        expect(tip()).toBeNull();
    });
});

describe('the element', () => {
    it('without a reason shows nothing', () => {
        el('c').dispatchEvent(pointer('pointerenter'));
        el('c').focus();
        el('c').click();
        vi.runAllTimers();
        expect(tip()).toBeNull();
    });

    it('changes the text on show, and takes it away once there is no reason', async () => {
        el('a').focus();
        await wrapper.setProps({ a: 'Another reason' });
        expect(tip().textContent).toBe('Another reason');
        await wrapper.setProps({ a: '' });
        expect(tip()).toBeNull();
    });

    it('takes its tooltip with it, shown or still to come', () => {
        el('a').focus();
        wrapper.unmount();
        expect(tip()).toBeNull();
        wrapper = mountTwo();
        el('a').dispatchEvent(pointer('pointerenter'));
        wrapper.unmount();
        vi.runAllTimers();
        expect(tip()).toBeNull();
        wrapper = mountTwo();
    });
});

describe('tooltipPosition', () => {
    const view = { width: 1000, height: 600 };
    const size = { width: 200, height: 30 };

    it('is centred under the element', () => {
        expect(tooltipPosition({ left: 400, top: 100, width: 40, height: 30 }, size, view)).toEqual({ left: 320, top: 134 });
    });

    it('goes above at the bottom of the window, and stays inside its sides', () => {
        expect(tooltipPosition({ left: 400, top: 560, width: 40, height: 30 }, size, view).top).toBe(526);
        expect(tooltipPosition({ left: 0, top: 100, width: 40, height: 30 }, size, view).left).toBe(4);
        expect(tooltipPosition({ left: 960, top: 100, width: 40, height: 30 }, size, view).left).toBe(796);
    });
});
