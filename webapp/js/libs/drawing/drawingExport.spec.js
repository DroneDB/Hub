/**
 * The names of the exports of the drawing viewer.
 */
import { describe, it, expect } from 'vitest';
import { exportFileName } from './drawingExport';

describe('exportFileName', () => {
    it.each([
        ['plans/floor.dxf', 'png', 'floor-drawing.png'],
        ['floor.plan.v2.DWG', 'pdf', 'floor.plan.v2-drawing.pdf'],
        ['floor', 'png', 'floor-drawing.png'],
        ['a/b/Città.dxf', 'pdf', 'Città-drawing.pdf']
    ])('%s as %s is %s', (path, extension, name) => {
        expect(exportFileName(path, extension)).toBe(name);
    });
});
