import { describe, it, expect } from 'vitest';
import { unitsOf, UNNAMED_UNITS } from './drawingUnits';

const local = units => ({ properties: { georeferenced: false, vector: { units } } });
/** A georeferenced drawing whose header says inches, as GDAL writes it */
const placed = crs => ({ properties: { georeferenced: true, vector: { units: 'in', crs } } });
const DEGREES = { name: 'degrees', known: true, degrees: true };
const units = name => ({ name, known: name !== UNNAMED_UNITS, degrees: false });

describe('unitsOf', () => {
    it.each([
        ['a local drawing: the units of its header', local('mm'), units('mm')],
        ['a padded name', local(' ft '), units('ft')],
        ['an empty name', local(''), units(UNNAMED_UNITS)],
        ['no vector properties', { properties: {} }, units(UNNAMED_UNITS)],
        ['no entry', null, units(UNNAMED_UNITS)],
        ['a georeferenced drawing in metres, whatever its header says', placed({ label: 'EPSG:32632', metresPerUnit: 1 }), units('m')],
        ['one in international feet', placed({ metresPerUnit: 0.3048 }), units('ft')],
        ['one in US survey feet', placed({ metresPerUnit: 1200 / 3937 }), units('ft')],
        ['one in another unit', placed({ metresPerUnit: 1000 }), units(UNNAMED_UNITS)],
        ['one indexed before the factor was written', placed({ label: 'EPSG:32632' }), units(UNNAMED_UNITS)],
        ['longitude and latitude', placed({ label: 'EPSG:4258', metresPerUnit: 111320 }), DEGREES],
        ['longitude and latitude, indexed before the factor was written', placed({ source: 'lonlat', label: 'EPSG:4326' }), DEGREES]
    ])('%s', (_, entry, expected) => {
        expect(unitsOf(entry)).toEqual(expected);
    });
});
