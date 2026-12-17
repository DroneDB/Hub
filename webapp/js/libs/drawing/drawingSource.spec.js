import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { drawingSourceOf } from './drawingSource';

const dataset = { downloadUrl: (path, { inline, version }) => `/download/${path}?inline=${inline ? 1 : 0}&v=${version}` };
const entry = (path, extra = {}) => ({ type: ddb.entry.type.VECTOR, path, hash: 'h1', size: 2048, ...extra });
const DXF_ARTIFACT = { role: 'vector.dxf', url: 'https://proxy.invalid/orgs/o/ds/d/build/h/vec/drawing.dxf?v=1', mediaType: 'image/vnd.dxf' };

describe('drawingSourceOf', () => {
    it.each([
        ['a DXF is its own file, of the size the entry says', entry('a.dxf'), { url: '/download/a.dxf?inline=1&v=h1', byteLength: 2048 }],
        ['a DXF replaced under the same name has another address', entry('a.dxf', { hash: 'h2' }), { url: '/download/a.dxf?inline=1&v=h2', byteLength: 2048 }],
        ['a DXF with no size in the entry', entry('a.dxf', { size: undefined }), { url: '/download/a.dxf?inline=1&v=h1', byteLength: null }],
        ['a DWG is the DXF its build made, by path and query as the Hub requests artifacts', entry('a.dwg', { artifacts: [DXF_ARTIFACT] }), { url: '/orgs/o/ds/d/build/h/vec/drawing.dxf?v=1', byteLength: null }]
    ])('%s', (_, e, source) => {
        expect(drawingSourceOf(dataset, e)).toEqual(source);
    });

    it('says so when a DWG has no DXF', () => {
        expect(() => drawingSourceOf(dataset, entry('a.dwg'))).toThrow(/not available/);
    });
});
