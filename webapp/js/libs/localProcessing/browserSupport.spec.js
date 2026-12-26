/** Whether this computer has a graphics processor for WebSfM: a slow first answer, a renderer in software, none. */
import { describe, it, expect, vi, afterEach } from 'vitest';

/** The module of a freshly loaded page whose requestAdapter gives `answers` in turn, then the last one again. */
async function page(...answers) {
    vi.resetModules();
    vi.useFakeTimers();
    const requestAdapter = vi.fn(async () => (answers.length > 1 ? answers.shift() : answers[0]));
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    return { ...await import('./browserSupport'), requestAdapter };
}

/** The answer of one probe, its pauses run through. */
async function answer({ probeWebGpu }) {
    const asked = probeWebGpu();
    await vi.advanceTimersByTimeAsync(3000);
    return asked;
}

const gpu = { info: { vendor: 'nvidia' } };

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the graphics processor', () => {
    it('is asked for again after an empty answer, by one probe, and counts as present until there is an answer', async () => {
        const browser = await page(null, null, gpu);

        const early = browser.probeWebGpu();
        const dialog = browser.probeWebGpu();

        expect(dialog).toBe(early);
        expect(browser.webGpuAvailable()).toBe(true);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await dialog).toBe(true);
        expect(browser.webGpuAvailable()).toBe(true);
        expect(browser.requestAdapter).toHaveBeenCalledTimes(3);
    });

    it('after three empty answers is asked for once more, 30 seconds later', async () => {
        const browser = await page(null, null, null, gpu);

        expect(await answer(browser)).toBe(false);
        expect(await answer(browser)).toBe(false);
        expect(browser.webGpuAvailable()).toBe(false);
        expect(browser.requestAdapter).toHaveBeenCalledTimes(3);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(await answer(browser)).toBe(true);
        expect(browser.requestAdapter).toHaveBeenCalledTimes(4);
    });

    it('is asked for again within those 30 seconds by a window that opens, once for two', async () => {
        const browser = await page(null, null, null, gpu);
        expect(await answer(browser)).toBe(false);

        const windows = await Promise.all([browser.probeComputer(), browser.probeComputer()]);

        expect(windows.map(computer => computer.webgpu)).toEqual([true, true]);
        expect(browser.webGpuAvailable()).toBe(true);
        expect(browser.requestAdapter).toHaveBeenCalledTimes(4);
    });

    it.each([
        ['the flag of its info', { info: { isFallbackAdapter: true } }],
        ['the flag of an older browser', { info: {}, isFallbackAdapter: true }],
        ['its name', { info: { architecture: 'swiftshader' } }]
    ])('is not a software renderer, told by %s, and the answer is kept', async (_, adapter) => {
        const browser = await page(adapter);

        expect(await answer(browser)).toBe(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(await answer(browser)).toBe(false);
        expect(browser.webGpuAvailable()).toBe(false);
        expect(browser.requestAdapter).toHaveBeenCalledTimes(1);
    });
});
