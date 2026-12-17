/**
 * The name of a feature of a vector tile layer is drawn once, though the feature comes in a piece per tile it
 * crosses (and in the buffers of the tiles around it).
 */
import { describe, it, expect } from 'vitest';
import RenderFeature from 'ol/render/Feature';
import { labelAnchor, recordTileFeatures } from './mvtLabels';
import { createMvtStyleFunction, createMvtVectorStyles } from '@/composables/useMvtLayer';
import { createCadStyler } from './cadMapStyle';

// Two tiles side by side, as a source loads them: each with its extent and its pieces (a buffer of 8 around it)
const A = [0, 0, 100, 100];
const B = [100, 0, 200, 100];
const C = [0, 100, 100, 200];
const props = { name: 'Beta road' };
const line = (flat, ends = [flat.length]) => new RenderFeature('LineString', flat, ends, 2, props, 1);
const tile = (extent, features) => {
    recordTileFeatures({ extent, getFeatures: () => features });
    return features;
};

/** A V-shaped line from (10, 10) up to (110, 90) and down to (190, 10), cut by the tiles A and B. */
function vLine() {
    return [
        ...tile(A, [line([10, 10, 108, 88.2])]),
        ...tile(B, [line([92, 72.4, 110, 90, 190, 10])]),
        // The apex is in the buffer of the tile above A
        ...tile(C, [line([108, 108, 110, 90, 108, 92], [6])])
    ];
}

const labels = result => (Array.isArray(result) ? result : [result]).filter(s => s.getText() && s.getText().getText());

describe('the label of a vector tile feature', () => {
    it('is drawn once for a line over several tiles, in the middle of the piece where it starts', () => {
        const style = createMvtStyleFunction({ styles: createMvtVectorStyles('rgba(0, 0, 255, 0.8)'), getZoom: () => 17 });
        const drawn = vLine().flatMap(piece => labels(style(piece)));
        expect(drawn).toHaveLength(1);
        expect(drawn[0].getText().getText()).toBe('Beta road');
        expect(drawn[0].getGeometry().getCoordinates()).toEqual([59, 49.1]);
    });

    it('is drawn by no piece below the zoom of the labels', () => {
        const style = createMvtStyleFunction({ styles: createMvtVectorStyles('rgba(0, 0, 255, 0.8)'), getZoom: () => 15 });
        expect(vLine().flatMap(piece => labels(style(piece)))).toEqual([]);
    });

    it('is drawn by the tile that holds a point, not by the buffers of its neighbours', () => {
        const point = extent => tile(extent, [new RenderFeature('Point', [99, 50], [2], 2, { name: 'Alpha tower' }, 2)])[0];
        expect(labelAnchor(point(A))).toEqual([99, 50]);
        expect(labelAnchor(point(B))).toBeNull();
    });

    it('takes the middle of a line that one tile holds whole, and not its piece in the buffer of the next tile', () => {
        const whole = tile(A, [line([10, 10, 50, 50, 90, 10])])[0];
        expect(labelAnchor(whole)).toEqual([50, 50]);
        const buffered = tile(B, [line([92, 20, 98, 30])])[0];
        expect(labelAnchor(buffered)).toBeNull();
    });

    it('puts the label of a polygon at the inner point of the piece of the tile that holds it', () => {
        const square = extent => tile(extent, [new RenderFeature('Polygon', [20, 20, 60, 20, 60, 60, 20, 60, 20, 20], [10], 2, { name: 'Gamma park' }, 3)])[0];
        expect(labelAnchor(square(A))).toEqual([40, 40]);
        expect(labelAnchor(square(B))).toBeNull();
    });

    it('labels a piece whose tile is not known at its own anchor', () => {
        expect(labelAnchor(line([10, 10, 30, 10]))).toEqual([20, 10]);
    });
});

describe('the style function of a CAD layer', () => {
    const styles = createMvtVectorStyles('rgba(0, 0, 255, 0.8)');
    const plain = createMvtStyleFunction({ styles, getZoom: () => 17 });
    const withCad = (selected = false) => createMvtStyleFunction({
        styles, getZoom: () => 17, isSelected: () => selected, cad: createCadStyler({ metresPerUnit: 1, color: 'rgba(0, 0, 255, 0.8)' })
    });
    const piece = (properties, type = 'LineString') => new RenderFeature(type, type === 'Point' ? [5, 5] : [0, 0, 10, 0], type === 'Point' ? [2] : [4], 2, properties, 7);

    it('draws a feature with no style string as before, with its label', () => {
        const feature = piece({ name: 'Beta road' });
        const before = plain(feature, 1);
        const after = withCad()(feature, 1);
        expect(after).toHaveLength(before.length);
        expect(after[0].getStroke().getColor()).toBe(before[0].getStroke().getColor());
        expect(after[1].getText().getText()).toBe('Beta road');
    });

    it('draws a feature with a style string in its colour', () => {
        const drawn = withCad()(piece({ OGR_STYLE: 'PEN(c:#ff0000)' }), 1);
        expect(drawn[0].getStroke().getColor()).toBe('#ff0000');
    });

    it('keeps the selection style of a selected layer for a line, as before', () => {
        const feature = piece({ OGR_STYLE: 'PEN(c:#ff0000)' });
        const selected = createMvtStyleFunction({ styles, getZoom: () => 17, isSelected: () => true })(feature, 1);
        expect(selected.getStroke().getColor()).toBe('rgba(255, 158, 103, 0.8)');
        expect(withCad(true)(feature, 1).getStroke().getColor()).toBe(selected.getStroke().getColor());
    });
});
