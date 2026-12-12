/**
 * The speed of the camera in Potree's menu is written in the browser's locale, after Potree's own toFixed(1).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { localiseMoveSpeed, moveSpeedText } from './moveSpeedLabel';

/** A Potree viewer as far as its speed goes: listeners in the order they were added, Potree's first */
function viewerWith(speed) {
    const listeners = [];
    const viewer = {
        speed,
        getMoveSpeed: () => viewer.speed,
        addEventListener: (type, fn) => listeners.push({ type, fn }),
        removeEventListener: (type, fn) => listeners.splice(listeners.findIndex(l => l.type === type && l.fn === fn), 1),
        setMoveSpeed(value) {
            viewer.speed = value;
            listeners.filter(l => l.type === 'move_speed_changed').forEach(l => l.fn({ type: 'move_speed_changed' }));
        },
        listeners
    };
    return viewer;
}

/** The menu as Potree builds it, with its label written by Potree (toFixed) on each change */
function menuOf(viewer) {
    const root = document.createElement('div');
    root.innerHTML = '<li><span>Speed</span>: <span id="lblMoveSpeed"></span></li>';
    const label = root.querySelector('#lblMoveSpeed');
    viewer.addEventListener('move_speed_changed', () => { label.innerHTML = viewer.getMoveSpeed().toFixed(1); });
    label.innerHTML = viewer.getMoveSpeed().toFixed(1);
    return { root, label };
}

const languages = vi.spyOn(navigator, 'languages', 'get');
const language = vi.spyOn(navigator, 'language', 'get');
const inLocale = tag => { languages.mockReturnValue([tag]); language.mockReturnValue(tag); };
afterEach(() => inLocale('en-US'));

describe('the speed of Potree\'s menu', () => {
    it('is written in the locale when the menu is there and after each change', () => {
        inLocale('it-IT');
        const viewer = viewerWith(305);
        const { root, label } = menuOf(viewer);
        localiseMoveSpeed(viewer, root);
        expect(label.textContent).toBe('305,0');
        viewer.setMoveSpeed(1234.56);
        expect(label.textContent).toBe('1.234,6');
    });

    it('has the en-US form in English', () => {
        inLocale('en-US');
        expect(moveSpeedText(305)).toBe('305.0');
    });

    it('stops writing it when asked, leaving Potree\'s text', () => {
        inLocale('de-DE');
        const viewer = viewerWith(2.5);
        const { root, label } = menuOf(viewer);
        const stop = localiseMoveSpeed(viewer, root);
        expect(label.textContent).toBe('2,5');
        stop();
        viewer.setMoveSpeed(3.25);
        expect(label.textContent).toBe('3.3');
    });
});
