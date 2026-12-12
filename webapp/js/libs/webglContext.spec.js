import { describe, it, expect, vi } from 'vitest';
import { watchContextLoss } from './webglContext';

const lose = canvas => {
    const event = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(event);
    return event;
};
const restore = canvas => canvas.dispatchEvent(new Event('webglcontextrestored'));

describe('watchContextLoss', () => {
    it('asks the browser for the context back, and says when it is lost and when it is back', () => {
        const canvas = document.createElement('canvas');
        const onLost = vi.fn();
        const onRestored = vi.fn();
        const watch = watchContextLoss(canvas, { onLost, onRestored });
        expect(watch.lost).toBe(false);

        const event = lose(canvas);
        expect(event.defaultPrevented).toBe(true);
        expect(onLost).toHaveBeenCalledTimes(1);
        expect(watch.lost).toBe(true);
        expect(onRestored).not.toHaveBeenCalled();

        restore(canvas);
        expect(onRestored).toHaveBeenCalledTimes(1);
        expect(watch.lost).toBe(false);
    });

    it('follows every loss of the context, not only the first', () => {
        const canvas = document.createElement('canvas');
        const onLost = vi.fn();
        const watch = watchContextLoss(canvas, { onLost });
        for (let i = 0; i < 3; i++) {
            lose(canvas);
            restore(canvas);
        }
        expect(onLost).toHaveBeenCalledTimes(3);
        expect(watch.lost).toBe(false);
    });

    it('prevents the default of the loss even when nobody listens', () => {
        const canvas = document.createElement('canvas');
        watchContextLoss(canvas);
        expect(lose(canvas).defaultPrevented).toBe(true);
        expect(() => restore(canvas)).not.toThrow();
    });

    it('stops listening to both events', () => {
        const canvas = document.createElement('canvas');
        const onLost = vi.fn();
        const onRestored = vi.fn();
        const watch = watchContextLoss(canvas, { onLost, onRestored });
        watch.stop();
        const event = lose(canvas);
        restore(canvas);
        expect(onLost).not.toHaveBeenCalled();
        expect(onRestored).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        expect(watch.lost).toBe(false);
    });
});
