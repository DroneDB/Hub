/**
 * The stores that watch their state are made at boot, outside any component: a watcher made in a store's setup keeps
 * the component that was being set up then, so a store made by its first user kept that component (a closed page or
 * viewer) for the life of the page.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import { createPinia } from 'pinia';
import { defineComponent, h, getCurrentInstance } from 'vue';
import { mount } from '@vue/test-utils';

vi.mock('./preferences', () => ({ usePreferencesStore: vi.fn() }));
const { usePreferencesStore } = await import('./preferences');
const { useClipboardStore } = await import('./clipboard');
const { startAppStores } = await import('./appStores');

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

afterEach(() => { vi.clearAllMocks(); });

/** Mounts and unmounts a component that uses the clipboard, and tells whether it can still be collected after that */
async function userOfTheClipboardIsCollected(pinia) {
    let instance;
    const Page = defineComponent({
        setup() {
            useClipboardStore(pinia);
            instance = new WeakRef(getCurrentInstance());
            return () => h('div');
        }
    });
    (() => { mount(Page).unmount(); })();
    for (let i = 0; i < 5 && instance.deref(); i++) {
        await new Promise(resolve => setImmediate(resolve));
        gc();
    }
    return instance.deref() === undefined;
}

describe('startAppStores', () => {
    it('makes the clipboard, and the preferences unless the view is embedded', () => {
        const pinia = createPinia();
        startAppStores(pinia, { embed: false });
        expect(pinia._s.has('clipboard')).toBe(true);
        expect(usePreferencesStore).toHaveBeenCalledWith(pinia);

        const embedded = createPinia();
        startAppStores(embedded, { embed: true });
        expect(embedded._s.has('clipboard')).toBe(true);
        expect(usePreferencesStore).toHaveBeenCalledTimes(1);
    });

    it('leaves nothing for the clipboard\'s watcher to keep of the first component that uses it', async () => {
        const pinia = createPinia();
        startAppStores(pinia, { embed: false });
        expect(await userOfTheClipboardIsCollected(pinia)).toBe(true);
    });

    it('a clipboard made by its first user keeps that user, the case the boot avoids', async () => {
        expect(await userOfTheClipboardIsCollected(createPinia())).toBe(false);
    });
});
