import { describe, it, expect, vi, afterEach } from 'vitest';
import { measurementsToDxf, DxfCrsMissingError, dxfText, layerNameOf, interiorPointOf } from './measurementDxf';

const METRE = { code: 'm', metresPerUnit: 1 };
const US_FOOT = { code: 'ftUS', metresPerUnit: 1200 / 3937 };

// One degree is 100 000 units: easy to read in the file
const crsOf = (extra = {}) => ({
    kind: 'utm', name: 'WGS 84 / UTM zone 32N', epsg: 32632, unit: METRE,
    project: (lon, lat) => [lon * 100000, lat * 100000], ...extra
});

const feature = (geometry, properties) => ({ type: 'Feature', geometry, properties });
const point = (properties = {}, at = [1, 2]) => feature({ type: 'Point', coordinates: at }, { measurementType: 'point', ...properties });
const SQUARE = [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0]];
const area = (properties = {}) => feature({ type: 'Polygon', coordinates: [SQUARE] }, { measurementType: 'area', ...properties });
const line = (properties = {}) => feature({ type: 'LineString', coordinates: [[0, 0], [0.001, 0], [0.002, 0.001]] }, { measurementType: 'length', ...properties });
const collection = (...features) => ({ type: 'FeatureCollection', features });

// The file as its group codes and values, read as the one-byte characters it is written in
const read = bytes => {
    const lines = Array.from(bytes, b => String.fromCharCode(b)).join('').split('\n');
    expect(lines.pop()).toBe('');
    expect(lines.length % 2).toBe(0);
    const pairs = [];
    for (let i = 0; i < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
    return pairs;
};
const dxf = (geojson, options = {}) => {
    const result = measurementsToDxf(geojson, { crs: crsOf(), ...options });
    return { ...result, pairs: read(result.bytes) };
};
const entities = pairs => {
    const start = pairs.findIndex(([c, v]) => c === 2 && v === 'ENTITIES');
    return pairs.slice(start + 1, pairs.findIndex(([c, v], i) => i > start && c === 0 && v === 'ENDSEC')).reduce((acc, [c, v]) => {
        if (c === 0) acc.push({ type: v, codes: [] });
        else acc[acc.length - 1].codes.push([c, v]);
        return acc;
    }, []);
};
const top = list => list.filter(e => ['POINT', 'TEXT', 'POLYLINE'].includes(e.type));
const codeOf = (e, code) => e.codes.find(([c]) => c === code)?.[1];
const layersOf = pairs => pairs.filter(([c], i) => c === 2 && pairs[i - 1][0] === 0 && pairs[i - 1][1] === 'LAYER').map(([, v]) => v);

describe('measurementsToDxf', () => {
    afterEach(() => vi.useRealTimers());

    it('writes a release 12 file with the structure CAD programs and GDAL need', () => {
        const { pairs } = dxf(collection(point({ name: 'P' }), line({ name: 'Fence', displayValue: '12 m' }), area({ name: 'Field' })));
        expect(pairs[0]).toEqual([999, 'CRS: EPSG:32632 WGS 84 / UTM zone 32N']);
        expect(pairs).toContainEqual([1, 'AC1009']);
        expect(pairs).toContainEqual([3, 'ANSI_1252']);
        expect(pairs.slice(-2)).toEqual([[0, 'ENDSEC'], [0, 'EOF']]);
        expect(pairs.filter(([c, v]) => c === 0 && v === 'EOF')).toHaveLength(1);

        // Every POLYLINE is followed by its VERTEX records and a SEQEND, and a layer used exists in the table
        const list = entities(pairs);
        const known = layersOf(pairs);
        for (let i = 0; i < list.length; i++) {
            expect(known).toContain(codeOf(list[i], 8));
            if (list[i].type !== 'POLYLINE') continue;
            let j = i + 1;
            while (list[j].type === 'VERTEX') j++;
            expect(j).toBeGreaterThan(i + 2);
            expect(list[j].type).toBe('SEQEND');
        }
        // A layer name of release 12
        for (const name of known) expect(name).toMatch(/^[A-Z0-9_$-]{1,31}$/);
    });

    it('writes each measurement once: a point and its name, a line or a ring and its label', () => {
        const result = dxf(collection(point({ name: 'P' }), point({}, [3, 4]), line({ name: 'Fence' }), line({}), area({ name: 'Field', displayValue: '1 ha' }), area({})));
        expect(top(entities(result.pairs)).map(e => e.type)).toEqual(['POINT', 'TEXT', 'POINT', 'POLYLINE', 'TEXT', 'POLYLINE', 'POLYLINE', 'TEXT', 'POLYLINE']);
        expect(result.entityCount).toBe(9);
    });

    it('writes a polygon with holes as one closed ring each, without the repeated first vertex', () => {
        const hole = [[0.0002, 0.0002], [0.0004, 0.0002], [0.0004, 0.0004], [0.0002, 0.0002]];
        const result = dxf(collection(feature({ type: 'Polygon', coordinates: [SQUARE, hole] }, { measurementType: 'area', name: 'Ring' })));
        const polylines = entities(result.pairs).reduce((acc, e) => {
            if (e.type === 'POLYLINE') acc.push({ flag: codeOf(e, 70), vertices: 0 });
            if (e.type === 'VERTEX') acc[acc.length - 1].vertices++;
            return acc;
        }, []);
        expect(polylines).toEqual([{ flag: '1', vertices: 4 }, { flag: '1', vertices: 3 }]);
    });

    it('writes a multi geometry as its parts and one label (after the first part)', () => {
        const multi = feature({ type: 'MultiLineString', coordinates: [[[0, 0], [0.001, 0]], [[0, 0.001], [0.001, 0.001]]] }, { measurementType: 'length', name: 'Two' });
        expect(top(entities(dxf(collection(multi)).pairs)).map(e => e.type)).toEqual(['POLYLINE', 'TEXT', 'POLYLINE']);
    });

    it('puts the label of a polygon inside it and the label of a line at its last vertex', () => {
        const { pairs } = dxf(collection(area({ name: 'Field' }), line({ name: 'Fence' })));
        const [fieldText, fenceText] = entities(pairs).filter(e => e.type === 'TEXT');
        expect([Number(codeOf(fieldText, 10)), Number(codeOf(fieldText, 20))]).toEqual([50, 50]);
        expect([Number(codeOf(fenceText, 10)), Number(codeOf(fenceText, 20))]).toEqual([200, 100]);
    });

    it('finds an interior point of a concave polygon that is inside it', () => {
        // A C shape: the mean of its vertices is in the notch
        const c = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10]];
        const [x, y] = interiorPointOf([c]);
        expect(y).toBe(5);
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(2);
    });

    it('keeps the text height at 1/200 of the diagonal, between 0.25 m and 10 m in the unit of the CRS', () => {
        const heightFor = (scale, crs) => {
            const p = point({ name: 'P' });
            p.geometry.coordinates = [scale, 0];
            const q = point({ name: 'Q' }, [0, 0]);
            return Number(codeOf(entities(dxf(collection(p, q), { crs }).pairs).find(e => e.type === 'TEXT'), 40));
        };
        // 100 m diagonal: 0.5 m; 10 m: below the lowest; 100 km: above the highest
        expect(heightFor(0.001, crsOf())).toBeCloseTo(0.5, 6);
        expect(heightFor(0.0001, crsOf())).toBeCloseTo(0.25, 6);
        expect(heightFor(1, crsOf())).toBeCloseTo(10, 6);
        expect(heightFor(1, crsOf({ unit: US_FOOT }))).toBeCloseTo(10 / US_FOOT.metresPerUnit, 6);
    });

    it('writes z in the unit of the CRS: the elevation of a point and the level of a contour in a length unit, not the elevation a line carries', () => {
        const contour = (props, name) => feature({ type: 'LineString', coordinates: [[0, 0], [0.001, 0]] }, { measurementType: 'contour', name, ...props });
        const result = dxf(collection(
            point({ elevation: 162.5, elevationRaster: 'dsm.tif' }),
            contour({ elev: 162, unit: 'm' }),
            contour({ elev: 29.1, unit: '°C' }),
            contour({ elev: 100, unit: 'ft' }),
            line({ elevation: 50 })
        ));
        const list = entities(result.pairs);
        expect(codeOf(list.find(e => e.type === 'POINT'), 30)).toBe('162.5');
        const vertexZ = list.filter(e => e.type === 'VERTEX').map(e => codeOf(e, 30));
        expect(vertexZ).toEqual(['162.0', '162.0', '0.0', '0.0', '30.48', '30.48', '0.0', '0.0', '0.0']);
        // A polyline above zero is a 3D polyline, whose vertices say so
        expect(list.filter(e => e.type === 'POLYLINE').map(e => codeOf(e, 70))).toEqual(['8', '0', '8', '0']);
        expect(list.filter(e => e.type === 'VERTEX').map(e => codeOf(e, 70))).toEqual(['32', '32', undefined, undefined, '32', '32', undefined, undefined, undefined]);

        const feet = dxf(collection(point({ elevation: 100 })), { crs: crsOf({ unit: US_FOOT }) });
        expect(Number(codeOf(entities(feet.pairs)[0], 30))).toBeCloseTo(100 / US_FOOT.metresPerUnit, 4);
    });

    it('exports the points without an elevation with z 0 and counts them', () => {
        const result = dxf(collection(
            point({ elevation: 10, elevationRaster: 'a.tif' }), point({ elevation: 11, elevationRaster: 'a.tif' }),
            point({}), point({}), point({})
        ));
        const points = entities(result.pairs).filter(e => e.type === 'POINT');
        expect(points).toHaveLength(5);
        expect(points.filter(e => codeOf(e, 30) === '0.0')).toHaveLength(3);
        expect(result.pointsWithoutElevation).toBe(3);
    });

    it('gives each group a layer and the measurements of no group MEASUREMENTS', () => {
        const groups = [{ id: 'g1', name: 'Área 1' }, { id: 'g2', name: 'Area 1' }, { id: 'g3', name: 'Area-1' }];
        const result = dxf(collection(
            area({ groupId: 'g1' }), area({ groupId: 'g2' }), area({ groupId: 'g3' }), area({}), area({ groupId: 'unknown' })
        ), { groups });
        const used = entities(result.pairs).filter(e => e.type === 'POLYLINE').map(e => codeOf(e, 8));
        expect(used).toEqual(['_REA_1', 'AREA_1', 'AREA-1', 'MEASUREMENTS', 'MEASUREMENTS']);
        expect(layersOf(result.pairs)).toEqual(['_REA_1', 'AREA_1', 'AREA-1', 'MEASUREMENTS']);
    });

    it('keeps a layer of groups with the same name apart and within 31 characters', () => {
        const groups = ['a b', 'A_B', 'a.b', 'x'.repeat(40), 'x'.repeat(40)].map((name, i) => ({ id: `g${i}`, name }));
        const result = dxf(collection(...groups.map(g => area({ groupId: g.id }))), { groups });
        const names = layersOf(result.pairs);
        expect(new Set(names).size).toBe(5);
        expect(names.slice(0, 3)).toEqual(['A_B', 'A_B_2', 'A_B_3']);
        for (const n of names) expect(n.length).toBeLessThanOrEqual(31);
        expect(names[4]).toBe('X'.repeat(29) + '_2');
    });

    it('reserves MEASUREMENTS for the measurements of no group', () => {
        const result = dxf(collection(area({ groupId: 'g' }), area({})), { groups: [{ id: 'g', name: 'measurements' }] });
        expect(layersOf(result.pairs)).toEqual(['MEASUREMENTS_2', 'MEASUREMENTS']);
    });

    it('writes text in Windows-1252 and what is outside it as \\U+XXXX', () => {
        const result = dxf(collection(area({ name: 'Caffè 12.5 m²' }), area({ name: 'Ω test' }), area({ name: 'Price €5 “x”' })));
        const texts = entities(result.pairs).filter(e => e.type === 'TEXT').map(e => codeOf(e, 1));
        expect(texts).toEqual(['Caffè 12.5 m²', '\\U+03A9 test', 'Price \u00805 \u0093x\u0094']);
        // The byte of è is 0xE8 and not the two bytes of UTF-8
        const bytes = Array.from(result.bytes);
        const at = bytes.findIndex((b, i) => b === 0x43 && bytes[i + 4] === 0xE8);
        expect(at).toBeGreaterThan(0);
    });

    it('is not led by a name that holds line breaks or codes', () => {
        const base = dxf(collection(area({ name: 'A' }), point({ name: 'A' })));
        const hostile = dxf(collection(area({ name: 'A\n0\nLINE' }), point({ name: 'A\r\n0\r\nLINE' })));
        expect(hostile.entityCount).toBe(base.entityCount);
        expect(entities(hostile.pairs).map(e => e.type)).toEqual(entities(base.pairs).map(e => e.type));
        expect(entities(hostile.pairs).some(e => e.type === 'LINE')).toBe(false);

        const crs = crsOf({ name: 'Local\n0\nLINE\n8\nX', epsg: null });
        const withCrs = dxf(collection(area({ name: 'A' })), { crs });
        expect(entities(withCrs.pairs).map(e => e.type)).toEqual(entities(dxf(collection(area({ name: 'A' }))).pairs).map(e => e.type));
        expect(withCrs.pairs[0][0]).toBe(999);
        expect(withCrs.pairs[0][1]).toContain('Local');
        expect(withCrs.pairs.filter(([c]) => c === 999)).toHaveLength(2);
        expect(withCrs.fileName).toMatch(/^measurements_Local_0_LINE_8_X_\d+\.dxf$/);
    });

    it('writes the notes it is given as comments, cleaned like any string, after the CRS', () => {
        const base = dxf(collection(area({ name: 'A' })));
        const noted = dxf(collection(area({ name: 'A' })), { notes: ['The CRS of the raster\n0\nLINE was not used.', '  '] });
        const comments = noted.pairs.filter(([c]) => c === 999);
        expect(comments).toHaveLength(3);
        expect(comments[2][1]).toBe('The CRS of the raster 0 LINE was not used.');
        expect(entities(noted.pairs).map(e => e.type)).toEqual(entities(base.pairs).map(e => e.type));
        expect(noted.entityCount).toBe(base.entityCount);
    });

    it('writes numbers in plain decimal', () => {
        const tiny = feature({ type: 'Point', coordinates: [1e-9, 1e21] }, { measurementType: 'point', elevation: 1e-8 });
        const { pairs } = dxf(collection(tiny), { crs: crsOf({ project: () => [1e-9, 2e20] }) });
        const numbers = pairs.filter(([c]) => [10, 20, 30, 40].includes(c)).map(([, v]) => v);
        expect(numbers.length).toBeGreaterThan(0);
        for (const n of numbers) expect(n).toMatch(/^-?\d+\.\d+$/);
    });

    it('names the file after the CRS and the time of the export', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(1_700_000_000_123));
        expect(dxf(collection(point())).fileName).toBe('measurements_EPSG32632_1700000000123.dxf');
        expect(dxf(collection(point()), { crs: crsOf({ epsg: null, name: 'Local grid / site 1' }) }).fileName)
            .toBe('measurements_Local grid _ site 1_1700000000123.dxf');
        expect(dxf(collection(point()), { crs: crsOf({ epsg: null, name: null }) }).fileName)
            .toBe('measurements_unknown-crs_1700000000123.dxf');
    });

    it('writes an empty file for no measurement, and counts a feature with no geometry it cannot hold', () => {
        const result = dxf(collection(feature(null, { measurementType: 'area' })));
        expect(result.entityCount).toBe(0);
        expect(result.withoutGeometry).toBe(1);
        expect(layersOf(result.pairs)).toEqual([]);
        expect(result.pairs.slice(-1)).toEqual([[0, 'EOF']]);
    });

    it('asks for a CRS: a missing one is a typed error', () => {
        expect(() => measurementsToDxf(collection(point()), { crs: { kind: 'none' } })).toThrow(DxfCrsMissingError);
        expect(() => measurementsToDxf(collection(point()), { crs: null })).toThrow(DxfCrsMissingError);
    });
});

describe('dxfText and layerNameOf', () => {
    it.each([
        ['plain', 'plain'],
        ['two\nlines\r\n', 'two lines'],
        ['tab\there\u0000x', 'tab here x'],
        ['\u0085next line', 'next line'],
        ['Ω', '\\U+03A9'],
        // The escape has four hex digits: a character above U+FFFF has none
        ['a\u{1F600}Ω', 'a?\\U+03A9'],
        [null, '']
    ])('writes %j as %j', (input, expected) => {
        expect(dxfText(input)).toBe(expected);
    });

    it('cuts a string before the 255 characters of release 12, not inside an escape', () => {
        expect(dxfText('x'.repeat(400))).toHaveLength(255);
        const cut = dxfText('Ω'.repeat(100));
        expect(cut.length).toBeLessThanOrEqual(255);
        expect(cut).toMatch(/^(\\U\+03A9)+$/);
    });

    it.each([
        ['Group 1', 'GROUP_1'],
        ['Área', '_REA'],
        ['a-b$c_d', 'A-B$C_D'],
        ['\u{1F600}x', '_X'],
        ['   ', '']
    ])('makes the layer of %j: %j', (input, expected) => {
        expect(layerNameOf(input)).toBe(expected);
    });
});
