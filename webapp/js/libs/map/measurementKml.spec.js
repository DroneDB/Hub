import { describe, it, expect } from 'vitest';
import { measurementsToKml, xmlEscape } from './measurementKml';

const feature = (geometry, properties) => ({ type: 'Feature', geometry, properties });
const point = (properties = {}) => feature({ type: 'Point', coordinates: [11.25, 45.5] }, { measurementType: 'point', ...properties });
const RING = [[0, 0], [1, 0], [1, 1], [0, 0]];
const collection = (...features) => ({ type: 'FeatureCollection', features });

// The document through an XML parser: it is well formed, and each Placemark is read as a viewer reads it
const parse = kml => {
    const doc = new DOMParser().parseFromString(kml, 'text/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    return doc;
};
const placemarks = doc => Array.from(doc.getElementsByTagName('Placemark'));
const textOf = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent;
const dataOf = el => Object.fromEntries(Array.from(el.getElementsByTagName('Data')).map(d => [d.getAttribute('name'), d.textContent]));

describe('measurementsToKml', () => {
    it('has a Placemark for each measurement, of every geometry, and one without a geometry for a feature with none', () => {
        const doc = parse(measurementsToKml(collection(
            point({ name: 'P' }),
            feature({ type: 'LineString', coordinates: [[0, 0], [1, 1]] }, { measurementType: 'length' }),
            feature({ type: 'Polygon', coordinates: [RING] }, { measurementType: 'area' }),
            feature({ type: 'MultiPolygon', coordinates: [[RING], [RING]] }, { measurementType: 'area' }),
            feature(null, { measurementType: 'area' })
        )));
        expect(placemarks(doc)).toHaveLength(5);
        expect(['Point', 'LineString', 'Polygon', 'MultiGeometry'].map(tag => placemarks(doc)[4].getElementsByTagName(tag).length)).toEqual([0, 0, 0, 0]);
        expect(doc.getElementsByTagName('MultiGeometry')).toHaveLength(1);
        expect(doc.getElementsByTagName('LineString')).toHaveLength(1);
    });

    it('writes a polygon with its holes and a point with and without an elevation', () => {
        const hole = [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.2]];
        const doc = parse(measurementsToKml(collection(
            feature({ type: 'Polygon', coordinates: [RING, hole] }, { measurementType: 'area' }),
            point({ elevation: 162.5, elevationRaster: 'dsm.tif' }),
            point({})
        )));
        const [polygon, high, flat] = placemarks(doc);
        expect(polygon.getElementsByTagName('innerBoundaryIs')).toHaveLength(1);
        expect(textOf(high, 'coordinates')).toBe('11.25,45.5,162.5');
        expect(textOf(high, 'altitudeMode')).toBe('absolute');
        expect(textOf(flat, 'coordinates')).toBe('11.25,45.5');
        expect(flat.getElementsByTagName('altitudeMode')).toHaveLength(0);
    });

    it('names a Placemark after its name, else its reference, else its type', () => {
        const doc = parse(measurementsToKml(collection(point({ name: 'Gate', ref: 'A1' }), point({ ref: 'A2' }), point({}))));
        expect(placemarks(doc).map(p => textOf(p, 'name'))).toEqual(['Gate', 'A2', 'point']);
    });

    it('gives the colours as aabbggrr and the width of the line', () => {
        const doc = parse(measurementsToKml(collection(feature({ type: 'Polygon', coordinates: [RING] }, {
            measurementType: 'area', stroke: '#112233', 'stroke-opacity': 1, 'stroke-width': 3, fill: '#ff8000', 'fill-opacity': 0.5
        }))));
        const style = doc.getElementsByTagName('Style')[0];
        expect(textOf(style.getElementsByTagName('LineStyle')[0], 'color')).toBe('ff332211');
        expect(textOf(style, 'width')).toBe('3');
        expect(textOf(style.getElementsByTagName('PolyStyle')[0], 'color')).toBe('800080ff');
    });

    it('takes the colour of the group for a measurement with none, and draws no fill for an opacity of 0', () => {
        const doc = parse(measurementsToKml(
            collection(feature({ type: 'Polygon', coordinates: [RING] }, { measurementType: 'area', groupId: 'g', 'fill-opacity': 0 })),
            { groups: [{ id: 'g', name: 'Zones', color: '#00ff00' }] }
        ));
        const style = doc.getElementsByTagName('Style')[0];
        expect(textOf(style.getElementsByTagName('LineStyle')[0], 'color')).toBe('ff00ff00');
        expect(textOf(style.getElementsByTagName('PolyStyle')[0], 'fill')).toBe('0');
    });

    it('has the type, group, value and unit as extended data, and the groups as folders', () => {
        const doc = parse(measurementsToKml(collection(
            feature({ type: 'Polygon', coordinates: [RING] }, { measurementType: 'area', groupId: 'g', areaValue: 4880.12, unit: 'm²', displayValue: '0.49 ha' }),
            feature({ type: 'Polygon', coordinates: [RING] }, { measurementType: 'stockpile', netVolume: 12.5 }),
            point({})
        ), { groups: [{ id: 'g', name: 'Fields' }, { id: 'empty', name: 'Nothing' }] }));
        const [area, pile, pt] = placemarks(doc).map(dataOf);
        expect(area).toEqual({ type: 'area', group: 'Fields', value: '4880.12', unit: 'm²' });
        expect(pile).toEqual({ type: 'stockpile', value: '12.5', unit: 'm³' });
        expect(pt).toEqual({ type: 'point' });
        const folders = Array.from(doc.getElementsByTagName('Folder'));
        expect(folders.map(f => textOf(f, 'name'))).toEqual(['Fields']);
        expect(folders[0].getElementsByTagName('Placemark')).toHaveLength(1);
    });

    it('shows markup in a name or a description as text, also to a viewer that reads the description as HTML', () => {
        const hostile = '<img src=x onerror=alert(1)>';
        const kml = measurementsToKml(collection(point({ name: '<b>x</b>', description: `${hostile}\nline & two` })));
        const doc = parse(kml);
        const [p] = placemarks(doc);
        expect(textOf(p, 'name')).toBe('<b>x</b>');
        // What the viewer gets after the XML is read is HTML, and it holds no tag of the user's
        const html = textOf(p, 'description');
        expect(html).toBe('&lt;img src=x onerror=alert(1)&gt;<br>line &amp; two');
        expect(html.replace(/<br>/g, '')).not.toContain('<');
        expect(kml).not.toContain('<img');
        expect(kml).not.toContain('CDATA');
        expect(doc.getElementsByTagName('img')).toHaveLength(0);
    });

    it('drops the characters XML cannot hold and writes only what the geometry has', () => {
        const doc = parse(measurementsToKml(collection(point({ name: 'a\u0000b\u0008c' }), feature({ type: 'LineString', coordinates: [[0, 0], ['x', 1], [1, 1]] }, {}))));
        expect(textOf(placemarks(doc)[0], 'name')).toBe('abc');
        expect(textOf(placemarks(doc)[1], 'coordinates')).toBe('0,0 1,1');
    });

    it('writes an empty document for no measurement', () => {
        expect(placemarks(parse(measurementsToKml({ type: 'FeatureCollection', features: [] })))).toHaveLength(0);
        expect(placemarks(parse(measurementsToKml(null)))).toHaveLength(0);
    });
});

describe('xmlEscape', () => {
    it('escapes the five characters of XML', () => {
        expect(xmlEscape('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;\'&lt;/a&gt;');
    });
});
