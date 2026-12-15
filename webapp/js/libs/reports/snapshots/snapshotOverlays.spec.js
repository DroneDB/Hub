/**
 * What a snapshot has drawn over the map: the attribution text of the basemap in the bottom right corner and the legend
 * in the top left corner.
 */
import { describe, it, expect } from 'vitest';
import { fromLonLat, toLonLat } from 'ol/proj';
import { getDistance } from 'ol/sphere';
import { apply, compose, create as createTransform } from 'ol/transform';
import {
    attributionText, drawAttribution, drawLegend, overlayFontSize,
    niceLength, scaleBar, northDirection, drawNorthArrow, drawCaption, coordinateToImagePixel, drawMeasurementLabels
} from './snapshotOverlays';

function recorder() {
    const calls = [];
    const ctx = {
        save() {}, restore() {},
        measureText: text => ({ width: text.length * 10 }),
        fillRect: (...args) => calls.push({ op: 'fillRect', args, fill: ctx.fillStyle }),
        fillText: (...args) => calls.push({ op: 'fillText', args, fill: ctx.fillStyle })
    };
    return { ctx, calls };
}

describe('attributionText', () => {
    it('reads the text of the attributions of a source, which are HTML', () => {
        expect(attributionText({ getAttributions: () => () => ['© OpenStreetMap', '<a href="https://example.org">Example</a> data'] })).toBe('© OpenStreetMap Example data');
        expect(attributionText({ getAttributions: () => ['© Google Maps'] })).toBe('© Google Maps');
    });

    it('does not run markup of an attribution', () => {
        expect(attributionText({ getAttributions: () => ['<img src=x onerror="window.__ran = true">Text'] })).toBe('Text');
        expect(window.__ran).toBeUndefined();
    });

    it('is empty for a source with none', () => {
        expect(attributionText({ getAttributions: () => null })).toBe('');
        expect(attributionText(null)).toBe('');
    });
});

describe('drawAttribution', () => {
    it('writes the text in the bottom right corner on a plate', () => {
        const { ctx, calls } = recorder();
        drawAttribution(ctx, '© OpenStreetMap', 1600, 1000);
        const plate = calls.find(c => c.op === 'fillRect').args;
        const text = calls.find(c => c.op === 'fillText');
        expect(text.args[0]).toBe('© OpenStreetMap');
        // The plate ends at the corner, and the text is inside it
        expect(plate[0] + plate[2]).toBe(1600);
        expect(plate[1] + plate[3]).toBe(1000);
        expect(text.args[1]).toBeGreaterThan(plate[0]);
        expect(text.args[2]).toBeGreaterThan(plate[1]);
        expect(text.args[2]).toBeLessThan(1000);
    });

    it('draws nothing for an empty text, and scales the text with the width', () => {
        const { ctx, calls } = recorder();
        drawAttribution(ctx, '', 1600, 1000);
        expect(calls).toEqual([]);
        expect(overlayFontSize(1600)).toBeGreaterThan(overlayFontSize(640));
    });
});

describe('drawLegend', () => {
    it('draws a swatch in the colour and the name of each entry, top left', () => {
        const { ctx, calls } = recorder();
        drawLegend(ctx, [{ name: 'Crack', colour: '#ff0000' }, { name: 'Leak', colour: '#0000ff' }], 1600);
        expect(calls.filter(c => c.op === 'fillText').map(c => c.args[0])).toEqual(['Crack', 'Leak']);
        expect(calls.filter(c => c.op === 'fillRect' && ['#ff0000', '#0000ff'].includes(c.fill)).map(c => c.fill)).toEqual(['#ff0000', '#0000ff']);
        expect(calls.find(c => c.op === 'fillRect').args[0]).toBeLessThan(40);
    });

    it('draws nothing without entries', () => {
        const { ctx, calls } = recorder();
        drawLegend(ctx, [], 1600);
        expect(calls).toEqual([]);
    });
});

describe('scaleBar', () => {
    // The ground distance of the bar, measured on the sphere between the two ends of a horizontal bar at the centre
    const groundMetres = (bar, { resolution, center }) => {
        const [lon, lat] = toLonLat(center);
        const end = toLonLat([center[0] + bar.pixels * resolution, center[1]]);
        return getDistance([lon, lat], end);
    };
    const metresOf = bar => bar.value * { m: 1, km: 1000, ft: 0.3048, mi: 1609.344 }[bar.unit];

    it.each([
        [0, 1, 'metric'], [45, 1, 'metric'], [45, 40, 'metric'], [60, 7, 'metric'], [-33, 0.25, 'metric'],
        [45, 1, 'imperial'], [45, 400, 'imperial'], [20, 0.1, 'imperial']
    ])('is the ground distance it says at the centre, at %i degrees north, %d m per pixel, %s', (lat, resolution, units) => {
        const center = fromLonLat([10, lat]);
        const bar = scaleBar({ resolution, center, units, maxPixels: 300 });
        expect(bar.pixels).toBeGreaterThan(0);
        expect(bar.pixels).toBeLessThanOrEqual(300);
        // 2 % of the true distance on the ground, not of the distance on the projected plane
        expect(Math.abs(groundMetres(bar, { resolution, center }) / metresOf(bar) - 1)).toBeLessThan(0.02);
    });

    it('is a round number in the unit of the system', () => {
        const center = fromLonLat([10, 45]);
        expect(scaleBar({ resolution: 1, center, units: 'metric', maxPixels: 300 })).toMatchObject({ unit: 'm', value: 200 });
        expect(scaleBar({ resolution: 10, center, units: 'metric', maxPixels: 300 }).unit).toBe('km');
        expect(scaleBar({ resolution: 1, center, units: 'imperial', maxPixels: 300 }).unit).toBe('ft');
        expect(scaleBar({ resolution: 100, center, units: 'imperial', maxPixels: 300 }).unit).toBe('mi');
        expect(niceLength(0.7)).toBe(0.5);
        expect(niceLength(999)).toBe(500);
        expect(niceLength(1000)).toBe(1000);
    });
});

describe('north arrow', () => {
    it.each([
        [0, 0, -1], [Math.PI / 2, 1, 0], [Math.PI, 0, 1], [-Math.PI / 2, -1, 0]
    ])('points %f radians clockwise from up', (rotation, x, y) => {
        const north = northDirection(rotation);
        expect(north.x).toBeCloseTo(x);
        expect(north.y).toBeCloseTo(y);
    });

    it('is drawn with its tip where north is', () => {
        const rotations = [0, 0.7, -2.1];
        rotations.forEach(rotation => {
            const path = [];
            let circle = null;
            const ctx = {
                save() {}, restore() {}, beginPath() {}, closePath() {}, fill() {}, fillText() {},
                arc: (...args) => { circle = args; },
                moveTo: (...args) => path.push(args),
                lineTo() {}
            };
            drawNorthArrow(ctx, rotation, 1000);
            const tip = [path[0][0] - circle[0], path[0][1] - circle[1]];
            const length = Math.hypot(...tip);
            const north = northDirection(rotation);
            expect(tip[0] / length).toBeCloseTo(north.x);
            expect(tip[1] / length).toBeCloseTo(north.y);
        });
    });
});

describe('coordinateToImagePixel', () => {
    // The transform the OpenLayers map applies to place a coordinate on its pixels
    const mapPixel = (coordinate, { center, resolution, rotation, width, height }) =>
        apply(compose(createTransform(), width / 2, height / 2, 1 / resolution, -1 / resolution, -rotation, -center[0], -center[1]), [...coordinate]);

    it.each([0, 0.4, -1.2, Math.PI / 2, 3])('places a coordinate where the map does, at a rotation of %f', rotation => {
        const frame = { center: [1113194, 5621521], resolution: 2.35, rotation, width: 2800, height: 1800 };
        [[1113194, 5621521], [1113894, 5621021], [1112000, 5622500]].forEach(coordinate => {
            const [x, y] = coordinateToImagePixel(coordinate, frame);
            const [mx, my] = mapPixel(coordinate, frame);
            expect(x).toBeCloseTo(mx, 6);
            expect(y).toBeCloseTo(my, 6);
        });
    });

    it('puts the centre at the centre of the image', () => {
        expect(coordinateToImagePixel([5, 7], { center: [5, 7], resolution: 3, rotation: 1, width: 200, height: 100 })).toEqual([100, 50]);
    });
});

describe('drawMeasurementLabels', () => {
    const frame = { center: [0, 0], resolution: 1, rotation: 0, width: 200, height: 100 };
    const drawn = labels => {
        const { ctx, calls } = recorder();
        Object.assign(ctx, { strokeText: (...args) => calls.push({ op: 'strokeText', args }) });
        drawMeasurementLabels(ctx, labels, frame);
        return calls.filter(c => c.op === 'fillText').map(c => c.args[0]);
    };

    it('draws the labels that are on the image and leaves out those outside it and those without text', () => {
        expect(drawn([
            { coordinate: [10, 10], text: 'A' }, { coordinate: [1000, 0], text: 'far' }, { coordinate: [0, 0], text: '' }, { coordinate: [-50, -20], text: 'B' }
        ])).toEqual(['A', 'B']);
    });
});

describe('drawCaption', () => {
    it('draws its lines and leaves out the empty ones, and nothing when there are none', () => {
        const { ctx, calls } = recorder();
        drawCaption(ctx, ['2026-12-15', '', 'layer'], 1000);
        expect(calls.filter(c => c.op === 'fillText').map(c => c.args[0])).toEqual(['2026-12-15', 'layer']);
        const none = recorder();
        drawCaption(none.ctx, ['', ''], 1000);
        expect(none.calls).toEqual([]);
    });
});
