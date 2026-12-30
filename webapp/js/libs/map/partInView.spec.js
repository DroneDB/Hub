import { describe, it, expect } from 'vitest';
import { lineInView, areaInView } from './partInView';

const box = { left: 0, top: 0, right: 100, bottom: 100 };
const square = (from, to) => [[from, from], [to, from], [to, to], [from, to], [from, from]];

describe('the part of a shape in view', () => {
    it.each([
        ['crosses the view', [[-100, 50], [300, 50]], [50, 50]],
        ['turns in the view: the middle along it', [[-50, 20], [80, 20], [80, 200]], [80, 20]],
        ['crosses it twice: the longer stretch', [[-10, 90], [10, 110], [200, 110], [200, 40], [-10, 40]], [50, 40]],
        ['is not in the view', [[-10, 50], [-10, -50], [200, -50]], null]
    ])('of a line that %s', (_, line, point) => {
        expect(lineInView(line, box)).toEqual(point);
    });

    it.each([
        ['covers the view', [square(-500, 500)], [50, 50]],
        ['has a corner in the view', [square(60, 500)], [80, 80]],
        ['has a hole over the middle of the view: beside it', [square(-500, 500), [[-10, 15], [70, 15], [70, 85], [-10, 85], [-10, 15]]], [50, 10]],
        ['is in the view as a sliver no row crosses: on its outline', [[[-10, 50], [110, 50], [110, 50], [-10, 50]]], [50, 50]],
        ['is not in the view', [square(200, 500)], null],
        ['is around the view without covering it', [[[-50, -50], [-10, -50], [-10, 150], [150, 150], [150, 200], [-50, 200], [-50, -50]]], null]
    ])('of an area that %s', (_, rings, point) => {
        expect(areaInView(rings, box)).toEqual(point);
    });
});
