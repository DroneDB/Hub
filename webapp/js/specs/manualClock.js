/**
 * A clock that moves only when a spec moves it (`{ now, setTimeout, clearTimeout }`, the shape the upload modules take):
 * `advance(ms)` runs the timers that fall due, in order, and lets the promises they start settle before the next.
 */
export function manualClock(start = 0) {
    let t = start;
    let seq = 0;
    /** @type {Map<number, { at: number, f: () => void }>} */
    const timers = new Map();
    const settle = () => new Promise(r => setTimeout(r, 0));

    return {
        now: () => t,
        setTimeout(/** @type {() => void} */ f, /** @type {number} */ ms) {
            const id = ++seq;
            timers.set(id, { at: t + Math.max(0, ms), f });
            return id;
        },
        clearTimeout(/** @type {number} */ id) {
            timers.delete(id);
        },
        /** The timers waiting to run. */
        pending: () => timers.size,
        async advance(/** @type {number} */ ms) {
            const end = t + ms;
            await settle();
            for (;;) {
                let next = null;
                for (const [id, timer] of timers)
                    if (timer.at <= end && (!next || timer.at < next[1].at)) next = [id, timer];
                if (!next) break;
                timers.delete(next[0]);
                t = next[1].at;
                next[1].f();
                await settle();
            }
            t = end;
            await settle();
        }
    };
}
