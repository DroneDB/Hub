import { afterEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Tab from 'primevue/tab';
import Tabs from 'primevue/tabs';
import fs from 'node:fs';
import path from 'node:path';
import HubTabList from './HubTabList.js';

let wrapper;
afterEach(() => { wrapper?.unmount(); wrapper = null; });

/** A tab list of the given sizes, scrolled to `scrollLeft` (jsdom has no layout) */
async function listAt({ scrollLeft, scrollWidth, width }) {
    wrapper = mount({
        components: { HubTabList, Tab, Tabs },
        template: '<Tabs value="a"><HubTabList><Tab value="a">First</Tab><Tab value="b">Last</Tab></HubTabList></Tabs>'
    }, { attachTo: document.body, global: { plugins: [PrimeVue] } });
    const content = wrapper.find('.p-tablist-content');
    // jsdom gives an element without these no computed width of its border, which PrimeVue's own count reads
    content.element.style.cssText = 'border: 0px solid; padding: 0px';
    Object.defineProperty(wrapper.find('.p-tablist').element, 'offsetWidth', { value: width });
    for (const [name, value] of Object.entries({ scrollLeft, scrollWidth, clientWidth: width, offsetWidth: width })) {
        Object.defineProperty(content.element, name, { value, configurable: true });
    }
    await content.trigger('scroll');
    await flushPromises();
    return {
        tabs: wrapper.findAll('[role="tab"]').map(tab => tab.text()),
        previous: wrapper.find('.p-tablist-prev-button').exists(),
        next: wrapper.find('.p-tablist-next-button').exists()
    };
}

describe('HubTabList', () => {
    // Sizes measured in Chromium and Firefox with the User preferences scrolled to their last tab
    it.each([
        ['100 %', { scrollLeft: 102, scrollWidth: 804, width: 702 }],
        ['110 %', { scrollLeft: 101.81817626953125, scrollWidth: 804, width: 702 }],
        ['125 %', { scrollLeft: 102.4000015258789, scrollWidth: 805, width: 702 }],
        ['150 %', { scrollLeft: 102, scrollWidth: 804, width: 703 }],
        ['125 % in Firefox', { scrollLeft: 118.4000015258789, scrollWidth: 821, width: 702 }],
        ['100 %, right to left', { scrollLeft: -102, scrollWidth: 804, width: 702 }]
    ])('has no Next arrow over the last tab at the end of the list, on a screen at %s', async (_scale, sizes) => {
        expect(await listAt(sizes)).toEqual({ tabs: ['First', 'Last'], previous: true, next: false });
    });

    it('has the arrows of the sides there is more to see on', async () => {
        expect(await listAt({ scrollLeft: 0, scrollWidth: 804, width: 702 })).toMatchObject({ previous: false, next: true });
        wrapper.unmount();
        expect(await listAt({ scrollLeft: 50, scrollWidth: 804, width: 702 })).toMatchObject({ previous: true, next: true });
        wrapper.unmount();
        expect(await listAt({ scrollLeft: 0, scrollWidth: 702, width: 702 })).toMatchObject({ previous: false, next: false });
    });

    it('is the tab list of every component', () => {
        const root = path.resolve(__dirname, '..');
        const direct = fs.readdirSync(root, { recursive: true })
            .filter(file => /\.(vue|js)$/.test(file) && !/\.spec\.js$/.test(file))
            .filter(file => fs.readFileSync(path.join(root, file), 'utf8').includes("from 'primevue/tablist'"));
        expect(direct.map(file => file.replaceAll('\\', '/'))).toEqual(['components/HubTabList.js']);
    });
});
