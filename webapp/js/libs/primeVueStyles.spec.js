/**
 * PrimeVue's style elements stay in <head> for the life of the page; the onload handler PrimeVue gives each one is made
 * in the first component of its kind and kept that component (a closed viewer) reachable. It is taken off them.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { useStyle } from '@primevue/core/usestyle';
import { releasePrimeVueStyleHandlers } from './primeVueStyles';

// A component that loads a PrimeVue style of its own, as the first dialog or button of a page does
const styled = name => defineComponent({
    setup() {
        useStyle(`.${name} { color: red; }`, { name });
        return () => h('div');
    }
});
const styleNamed = name => document.head.querySelector(`style[data-primevue-style-id="${name}"]`);
// The observer runs once the task that added the element is done
const settle = () => new Promise(resolve => setTimeout(resolve));

let stop = () => {};
afterEach(() => {
    stop();
    document.head.querySelectorAll('style[data-primevue-style-id^="spec-"]').forEach(style => style.remove());
});

describe('releasePrimeVueStyleHandlers', () => {
    it('takes the handler off a style PrimeVue adds once it is watching, which then stays for the page', async () => {
        stop = releasePrimeVueStyleHandlers(document);
        const wrapper = mount(styled('spec-first'));
        await nextTick();
        await settle();
        wrapper.unmount();

        const style = styleNamed('spec-first');
        expect(style.isConnected).toBe(true);
        expect(style.onload).toBeNull();
    });

    it('takes it off a style that was in <head> before, and leaves other elements alone', async () => {
        const wrapper = mount(styled('spec-before'));
        await nextTick();
        expect(typeof styleNamed('spec-before').onload).toBe('function');
        const own = document.createElement('style');
        const keep = () => {};
        own.onload = keep;
        document.head.appendChild(own);

        stop = releasePrimeVueStyleHandlers(document);
        await settle();

        expect(styleNamed('spec-before').onload).toBeNull();
        expect(own.onload).toBe(keep);
        wrapper.unmount();
        own.remove();
    });

    it('stops watching when asked', async () => {
        releasePrimeVueStyleHandlers(document)();
        const wrapper = mount(styled('spec-after-stop'));
        await nextTick();
        await settle();
        expect(typeof styleNamed('spec-after-stop').onload).toBe('function');
        wrapper.unmount();
    });
});
