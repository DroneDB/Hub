import { describe, it, expect } from 'vitest';
import { cssColor, layerRows, UNNAMED_LAYER } from './drawingLayers';

describe('cssColor', () => {
    it.each([[0xffffff, '#ffffff'], [0, '#000000'], [0x0000ff, '#0000ff'], [0xff8000, '#ff8000']])('%i is %s', (rgb, css) => {
        expect(cssColor(rgb)).toBe(css);
    });
});

describe('layerRows', () => {
    it('keeps the names as the file has them, whatever they hold, and the state the viewer reports', () => {
        const hostile = '<img src=x onerror=alert(1)>';
        expect(layerRows([
            { name: 'WALLS', displayName: 'WALLS', color: 0xffffff, visible: true },
            { name: hostile, displayName: hostile, color: 0xff0000, visible: false },
            { name: 'A$0$B', displayName: 'B', color: 0x00ff00, visible: true },
            { name: '', displayName: '', color: 0, visible: true }
        ])).toEqual([
            { name: 'WALLS', label: 'WALLS', color: '#ffffff', visible: true },
            { name: hostile, label: hostile, color: '#ff0000', visible: false },
            { name: 'A$0$B', label: 'B', color: '#00ff00', visible: true },
            { name: '', label: UNNAMED_LAYER, color: '#000000', visible: true }
        ]);
    });

    it('is empty for a drawing with no layer', () => {
        expect(layerRows([])).toEqual([]);
    });
});
