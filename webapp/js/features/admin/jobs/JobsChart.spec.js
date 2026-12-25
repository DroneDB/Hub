/** The chart of the Jobs console: drawn with the colours of the theme, and again with those of the other scheme. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { applyScheme } from '@/libs/colorScheme';
import JobsChart from './JobsChart.vue';

vi.mock('chart.js', () => import('@/libs/jobs/chart.fixtures'));
const { Chart } = await import('chart.js');

const root = document.documentElement;
const light = root.style.getPropertyValue('--ddb-danger');

afterEach(() => {
    applyScheme('light');
    root.style.setProperty('--ddb-danger', light);
});

describe('JobsChart', () => {
    it('takes the colours of the new scheme when it changes, and goes with its owner', async () => {
        const wrapper = mount(JobsChart, {
            props: { labels: ['a'], series: [{ label: 'Failed', values: [1], tone: 'failed' }], label: 'Failures' }
        });
        await vi.dynamicImportSettled();
        await flushPromises();
        const [chart] = Chart.instances;
        expect(chart.data.datasets[0].backgroundColor).toBe(light);

        // What the stylesheet of the dark scheme does
        root.style.setProperty('--ddb-danger', '#ff8080');
        applyScheme('dark');
        expect(chart.data.datasets[0].backgroundColor).toBe('#ff8080');

        wrapper.unmount();
        expect(chart.destroyed).toBe(true);
        expect(Chart.instances).toHaveLength(1);
    });
});
