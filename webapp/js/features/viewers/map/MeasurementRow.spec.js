/**
 * A row of the measurement list: a point shows a globe whose tooltip has its coordinates in decimal degrees and in
 * degrees, minutes, seconds; any other measurement shows its value.
 */
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { fromLonLat } from 'ol/proj';
import MeasureControls from '@/libs/map/controls/measureControl';
import MeasurementRow from './MeasurementRow.vue';

const AnnotationChips = { template: '<span />' };
const mountRow = item => mount(MeasurementRow, { props: { item }, global: { stubs: { AnnotationChips } } });

describe('MeasurementRow coordinates', () => {
    it('shows a point as a globe with both notations in its tooltip, and not the coordinates as text', () => {
        const wrapper = mountRow({ type: 'point', name: 'Viewpoint', value: '50.853819, 20.648123', lat: 50.853819, lon: 20.648123 });
        const globe = wrapper.find('[data-testid="measurement-coords"]');
        expect(globe.exists()).toBe(true);
        expect(globe.classes()).toContain('fa-globe');
        expect(globe.attributes('title')).toBe('50.853819, 20.648123\n50°51\'13.75" N / 20°38\'53.24" E');
        expect(globe.attributes('aria-label')).toContain('50.853819, 20.648123');
        expect(wrapper.find('.measurement-value').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('50.853819');
    });

    it('signs the southern and western hemispheres in both notations', () => {
        const title = mountRow({ type: 'point', name: 'P', value: '', lat: -23.940175, lon: -31.138658 })
            .find('[data-testid="measurement-coords"]').attributes('title');
        expect(title).toBe('-23.940175, -31.138658\n23°56\'24.63" S / 31°08\'19.17" W');
    });

    it('shows the value of any other measurement as text, without a globe', () => {
        const wrapper = mountRow({ type: 'area', name: 'Car park', value: '2,326.13 m²' });
        expect(wrapper.find('[data-testid="measurement-coords"]').exists()).toBe(false);
        expect(wrapper.find('.measurement-value').text()).toBe('2,326.13 m²');
    });

    it('gets the latitude and longitude of a point from the measure control, and none for other kinds', () => {
        const control = new MeasureControls({});
        const point = new Feature(new Point(fromLonLat([20.648123, 50.853819])));
        point.set('measurementType', 'point');
        const item = control.measurementListItem(point);
        expect(item.lat).toBeCloseTo(50.853819, 6);
        expect(item.lon).toBeCloseTo(20.648123, 6);
        expect(item.value).toBe('50.853819, 20.648123');

        const area = new Feature(new Point([0, 0]));
        area.set('measurementType', 'area');
        expect('lat' in control.measurementListItem(area)).toBe(false);
    });
});
