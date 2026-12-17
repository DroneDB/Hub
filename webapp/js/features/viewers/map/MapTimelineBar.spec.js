import { describe, it, expect, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import MapTimelineBar from './MapTimelineBar.vue';

const stop = (path, date, extra = {}) => ({ path, name: path, date, drawable: true, placeholder: null, ...extra });
const STOPS = [stop('a.tif', '2026-01-10'), stop('b.tif', '2026-03-02'), stop('c.tif', null)];

let wrapper;
const render = props => {
    wrapper = mount(MapTimelineBar, { props: { stops: STOPS, current: 'b.tif', ...props } });
    return wrapper;
};
afterEach(() => wrapper?.unmount());

const slider = () => wrapper.find('input[type="range"]');
const button = name => wrapper.find(`button[aria-label="${name}"]`);

describe('MapTimelineBar', () => {
    it('shows the date and the name of the layer on the map, and No date for a layer without one', () => {
        render();
        expect(wrapper.find('[data-testid="timeline-title"]').text()).toBe('2026-03-02b.tif');
        wrapper.unmount();
        render({ current: 'c.tif' });
        expect(wrapper.find('.timeline-date').text()).toBe('No date');
    });

    it('is a slider with one position for each stop, whose value text is the date and the name', () => {
        render();
        expect(slider().attributes('max')).toBe('2');
        expect(slider().element.value).toBe('1');
        expect(slider().attributes('aria-valuetext')).toBe('2026-03-02, b.tif');
        expect(slider().attributes('aria-label')).toBeTruthy();
    });

    // The arrows go one stop, Home and End to the ends; a key that moves nothing asks for nothing
    it.each([
        ['ArrowRight', 'c.tif'], ['ArrowUp', 'c.tif'], ['ArrowLeft', 'a.tif'], ['ArrowDown', 'a.tif'], ['Home', 'a.tif'], ['End', 'c.tif']
    ])('goes to %s: %s', async (key, path) => {
        render();
        await slider().trigger('keydown', { key });
        expect(wrapper.emitted('select')).toEqual([[path]]);
    });

    it('does not go past the ends, and handles its keys alone: the other keys are left to the browser', () => {
        render({ current: 'c.tif' });
        const press = key => {
            const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
            slider().element.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(press('ArrowRight')).toBe(true);
        expect(press('End')).toBe(true);
        expect(press('Tab')).toBe(false);
        expect(wrapper.emitted('select')).toBeUndefined();
    });

    it('asks for the stop the slider is moved to', async () => {
        render();
        slider().element.value = '0';
        await slider().trigger('input');
        expect(wrapper.emitted('select')).toEqual([['a.tif']]);
    });

    it('has Previous, Next and Play, off where there is nothing to go to', async () => {
        render({ current: 'a.tif' });
        expect(button('Previous').attributes('disabled')).toBeDefined();
        await button('Next').trigger('click');
        await button('Play').trigger('click');
        expect(wrapper.emitted('next')).toHaveLength(1);
        expect(wrapper.emitted('toggle-play')).toHaveLength(1);
        wrapper.unmount();
        render({ current: 'c.tif' });
        expect(button('Next').attributes('disabled')).toBeDefined();
        await button('Previous').trigger('click');
        expect(wrapper.emitted('previous')).toHaveLength(1);
    });

    it('is Pause while it plays', () => {
        render({ playing: true });
        expect(button('Pause').exists()).toBe(true);
        expect(button('Play').exists()).toBe(false);
    });

    it('says what a layer that cannot be drawn says, in place of the layer', () => {
        render({ status: 'Building 40 %: b.tif' });
        expect(wrapper.find('[data-testid="timeline-status"]').text()).toBe('Building 40 %: b.tif');
        wrapper.unmount();
        render();
        expect(wrapper.find('[data-testid="timeline-status"]').exists()).toBe(false);
    });
});
