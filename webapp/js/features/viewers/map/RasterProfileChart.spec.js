import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import RasterProfileChart from './RasterProfileChart.vue';
import { PREF, removePref, setPref } from '@/libs/preferences';
import * as csv from '@/libs/csv';

const profile = {
    totalLength: 250, min: 100, max: 112.5, mean: 105, unit: 'm',
    samples: [{ distance: 0, value: 100, lon: 11, lat: 43 }, { distance: 250, value: null, lon: 11.002, lat: 43 }]
};
const summary = w => w.find('.profile-summary').text();

describe('RasterProfileChart', () => {
    afterEach(() => {
        removePref(PREF.MEASURE_UNIT);
        vi.restoreAllMocks();
    });

    it('writes the distances in the units of the map measurements', async () => {
        const w = mount(RasterProfileChart, { props: { profile, unit: 'm' } });
        expect(summary(w)).toContain('Length: 250 m');
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await w.vm.$nextTick();
        expect(summary(w)).toContain('Length: 820.21 ft');
        // The values stay in the unit of the raster
        expect(summary(w)).toContain('Max: 112.50 m');
    });

    it('exports the samples as CSV, distances in metres and nodata left empty', () => {
        const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        const w = mount(RasterProfileChart, { props: { profile } });
        w.find('button[aria-label="Export CSV"]').trigger('click');
        expect(saved).toHaveBeenCalledWith(
            'index,distance_m,value,unit,lon,lat\r\n0,0,100,m,11,43\r\n1,250,,m,11.002,43\r\n', 'raster-profile.csv');
    });
});

// An elevation model adds the slope to the chart and a slope column to the CSV file; any other raster stays as it is
describe('RasterProfileChart slope', () => {
    // 100 m at 5 %, 256 samples, with a gap of three samples in the middle
    const dsm = (gap = false) => ({
        totalLength: 100, unit: 'm',
        samples: Array.from({ length: 256 }, (_, i) => ({
            distance: (100 * i) / 255, value: gap && i >= 100 && i < 103 ? null : 100 + 0.05 * ((100 * i) / 255), lon: 11, lat: 43
        }))
    });
    const labels = w => w.findAll('.profile-slope dt').map(d => d.text());
    const values = w => Object.fromEntries(w.findAll('.profile-slope > div').map(d => [d.find('dt').text(), d.find('dd').text()]));
    const exported = (props) => {
        const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        mount(RasterProfileChart, { props }).find('button[aria-label="Export CSV"]').trigger('click');
        return saved.mock.calls[0][0].split('\r\n').filter(Boolean);
    };

    it('adds the slope rows for an elevation model, in the units of the user, and not for any other raster', async () => {
        const w = mount(RasterProfileChart, { props: { profile: dsm(), unit: 'm', elevation: true } });
        expect(labels(w)).toEqual(['Start elevation', 'End elevation', 'Average grade', 'Max slope (over 4.7 m)', 'Ascent', 'Descent', '3D length']);
        expect(values(w)['Ascent']).toBe('5.00 m');
        expect(values(w)['Average grade']).toBe('5.0% (2.9°)');
        expect(values(w)['Max slope (over 4.7 m)']).toBe('5.0% (2.9°)');
        expect(w.find('.profile-slope-note').exists()).toBe(false);
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await w.vm.$nextTick();
        expect(values(w)['Ascent']).toBe('16.40 ft');
        // The rest of the chart is as it was
        expect(summary(w)).toContain('Length: 328.08 ft');

        for (const props of [{ elevation: false }, { isThermal: true }]) {
            expect(mount(RasterProfileChart, { props: { profile: dsm(), unit: '°C', ...props } }).find('.profile-slope').exists()).toBe(false);
        }
    });

    it('states the gap of no data, and shows no row when no sample has data', () => {
        expect(mount(RasterProfileChart, { props: { profile: dsm(true), elevation: true } }).find('.profile-slope-note').exists()).toBe(true);
        const none = { totalLength: 10, unit: 'm', samples: [{ distance: 0, value: null }, { distance: 10, value: null }] };
        expect(mount(RasterProfileChart, { props: { profile: none, elevation: true } }).find('.profile-slope').exists()).toBe(false);
    });

    it('ends the CSV rows of an elevation model with slope_pct, empty where there is none, and leaves any other raster as it is', () => {
        const rows = exported({ profile: dsm(true), elevation: true });
        expect(rows[0]).toBe('index,distance_m,value,unit,lon,lat,slope_pct');
        // Each run has its slope, also at its ends; the three samples of the gap have none
        expect(rows[1].endsWith(',5')).toBe(true);
        expect(rows.filter(r => r.endsWith(',5'))).toHaveLength(253);
        expect(rows.filter(r => r.endsWith(','))).toHaveLength(3);
        expect(rows).toHaveLength(257);
        expect(exported({ profile: dsm(true), unit: '°C', isThermal: true })[0]).toBe('index,distance_m,value,unit,lon,lat');
    });
});

// The labels of the y axis are the values with their unit, and the chart leaves room for them
describe('RasterProfileChart y labels', () => {
    const thermal = {
        totalLength: 90, min: 12.76, max: 35.27, unit: '°C',
        samples: [{ distance: 0, value: 12.76 }, { distance: 45, value: 20 }, { distance: 90, value: 35.27 }]
    };
    const labels = w => w.findAll('text.label').map(t => t.text());
    const padLeft = w => Number(w.find('line.axis').attributes('x1'));

    it('shows each label as the value and its unit, in the one format', () => {
        const w = mount(RasterProfileChart, { props: { profile: thermal, unit: '°C', isThermal: true } });
        expect(labels(w).slice(0, 2)).toEqual(['35.3 °C', '12.8 °C']);
        expect(summary(w)).toContain('Min: 12.8 °C');
        expect(summary(w)).toContain('Max: 35.3 °C');
    });

    it('leaves room on the left for the longest label, at about 6.5 px a character', () => {
        const w = mount(RasterProfileChart, { props: { profile: thermal, unit: '°C', isThermal: true } });
        // '35.3 °C' is 7 characters
        expect(padLeft(w)).toBeGreaterThanOrEqual(7 * 6.5);
        const longer = mount(RasterProfileChart, {
            props: { profile: { ...thermal, min: -1234.5, max: 35.27 }, unit: 'W/m²' }
        });
        // Any other value has up to three decimals, trimmed, and the group separator of the locale (en): 13 characters
        expect(labels(longer)[1]).toBe('-1,234.5 W/m²');
        expect(padLeft(longer)).toBeGreaterThanOrEqual(13 * 6.5);
        expect(padLeft(longer)).toBeGreaterThan(padLeft(w));
    });
});

describe('RasterProfileChart Expand', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    const mountExpandable = () => mount(RasterProfileChart, { props: { profile, unit: 'm' }, attachTo: document.body, global: { plugins: [PrimeVue] } });

    it('has an Expand button, and opens the same chart in a wide window that the Close button ends', async () => {
        const w = mountExpandable();
        expect(document.querySelector('#raster-profile-expanded')).toBeNull();
        await w.find('button[aria-label="Expand the chart"]').trigger('click');
        await flushPromises();
        const dialog = document.querySelector('#raster-profile-expanded');
        expect(dialog.classList.contains('dialog-wide')).toBe(true);
        expect(dialog.querySelector('.raster-profile-chart.expanded .profile-svg')).not.toBeNull();
        // the larger chart has no Expand button of its own, and carries the colours of the panel
        expect(dialog.querySelector('button[aria-label="Expand the chart"]')).toBeNull();
        expect(dialog.querySelector('.analysis-panel.analysis-panel--raster')).not.toBeNull();
        dialog.querySelector('[data-cancel]').click();
        await flushPromises();
        expect(document.querySelector('#raster-profile-expanded')).toBeNull();
        w.unmount();
    });

    it('titles the window as the profile and reports the hovered sample of the larger chart to the map', async () => {
        const w = mountExpandable();
        await w.find('button[aria-label="Expand the chart"]').trigger('click');
        await flushPromises();
        expect(document.querySelector('#raster-profile-expanded .p-dialog-title').textContent).toBe('Value Profile');
        const inner = w.findAllComponents(RasterProfileChart).find(c => c.props('expanded'));
        inner.vm.setHover(0);
        expect(w.emitted('activeSample')).toEqual([[profile.samples[0]]]);
        w.unmount();
    });

    it('removes the map marker when the window closes while the larger chart shows a hover, and when the chart unmounts', async () => {
        const w = mountExpandable();
        await w.find('button[aria-label="Expand the chart"]').trigger('click');
        await flushPromises();
        const inner = w.findAllComponents(RasterProfileChart).find(c => c.props('expanded'));
        inner.vm.setHover(1);
        expect(w.emitted('activeSample')).toEqual([[profile.samples[1]]]);
        document.querySelector('#raster-profile-expanded [data-cancel]').click();
        await flushPromises();
        expect(w.emitted('activeSample')).toEqual([[profile.samples[1]], [null]]);
        w.unmount();

        // The chart itself unmounts while it shows a hover (the listener sees what the unmount says)
        const heard = vi.fn();
        const lone = mount(RasterProfileChart, { props: { profile, onActiveSample: heard } });
        lone.vm.setHover(0);
        lone.unmount();
        expect(heard.mock.calls).toEqual([[profile.samples[0]], [null]]);
        // Not hovered: nothing is said
        const quiet = vi.fn();
        mount(RasterProfileChart, { props: { profile, onActiveSample: quiet } }).unmount();
        expect(quiet).not.toHaveBeenCalled();
    });

    it('follows the height of its box as well as the width, so the text keeps its size', async () => {
        const observers = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(cb) { this.cb = cb; observers.push(this); }
            observe() {}
            disconnect() {}
        });
        const w = mount(RasterProfileChart, { props: { profile, expanded: true, expandable: false } });
        observers.at(-1).cb([{ contentRect: { width: 1500.4, height: 800.2 } }]);
        await w.vm.$nextTick();
        expect(w.find('svg').attributes('viewBox')).toBe('0 0 1500 800');
        w.unmount();
        vi.unstubAllGlobals();
    });
});
