import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { otherViewers } from './drawingAlternatives';

const dataset = { org: 'acme', ds: 'site' };
const drawing = (properties = {}) => ({ type: ddb.entry.type.VECTOR, path: 'plans/floor.dxf', properties });

describe('otherViewers', () => {
    it.each([
        ['a flat local drawing: the 3D viewer', drawing({ georeferenced: false }), ['unified']],
        ['a georeferenced drawing: the map', drawing({ georeferenced: true }), ['map']],
        ['an entry no other viewer opens', { type: ddb.entry.type.GENERIC, path: 'notes.dxf' }, []]
    ])('for %s', (_, entry, views) => {
        expect(otherViewers(dataset, entry).map(b => b.view)).toEqual(views);
    });

    it('never offers the drawing viewer itself, and offers a viewer that has several rows once', () => {
        const rows = [
            { id: 'a', view: 'drawing', label: 'A', icon: 'i', accepts: () => true },
            { id: 'b', view: 'unified', label: 'B', icon: 'i', accepts: () => true },
            { id: 'c', view: 'unified', label: 'C', icon: 'i', accepts: () => true },
            { id: 'd', view: null, label: 'D', icon: 'i', accepts: () => true }
        ];
        expect(otherViewers(dataset, drawing(), { viewers: rows }).map(b => b.id)).toEqual(['b']);
    });

    it('links to the file in the viewer, as a viewer only page when the page is one', () => {
        const [button] = otherViewers(dataset, drawing({ georeferenced: false }));
        expect(button.to).toMatch(/^\/r\/acme\/site\/view\/.+\/unified$/);
        const [embedded] = otherViewers(dataset, drawing({ georeferenced: false }), { viewerOnly: true });
        expect(embedded.to).toMatch(/\/unified\?embed=1$/);
    });
});
