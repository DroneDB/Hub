/**
 * chart.js for the specs of the Jobs console, whose environment has no canvas:
 *
 *   vi.mock('chart.js', () => import('@/libs/jobs/chart.fixtures'));
 *
 * `Chart.instances` holds every chart made, with its data and options.
 */
export class Chart {
    static instances = [];
    static register() { }

    constructor(canvas, { data, options }) {
        Object.assign(this, { canvas, data, options, destroyed: false });
        Chart.instances.push(this);
    }

    update() { }
    destroy() { this.destroyed = true; }
}

export const BarController = {};
export const BarElement = {};
export const CategoryScale = {};
export const Legend = {};
export const LinearScale = {};
export const LineController = {};
export const LineElement = {};
export const PointElement = {};
export const Tooltip = {};
