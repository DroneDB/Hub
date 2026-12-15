import { describe, it, expect } from 'vitest';
import { measurementValue, measurementName, plainNumber } from './measurementExportInfo';

describe('what the writers read of a measurement', () => {
    it.each([
        [{ measurementType: 'area', areaValue: 10, unit: 'm²' }, { text: '10 m²', number: 10, unit: 'm²' }],
        [{ measurementType: 'length', lengthValue: 2.5, unit: 'km', displayValue: '2.5 km' }, { text: '2.5 km', number: 2.5, unit: 'km' }],
        [{ measurementType: 'stockpile', netVolume: 3 }, { text: '3 m³', number: 3, unit: 'm³' }],
        [{ measurementType: 'contour', elev: 162, unit: 'm' }, { text: '162 m', number: 162, unit: 'm' }],
        [{ measurementType: 'point', latitude: 1 }, null],
        [{ measurementType: 'area', displayValue: '5 ha' }, { text: '5 ha', number: null, unit: '' }]
    ])('reads the value of %j', (props, expected) => {
        expect(measurementValue(props)).toEqual(expected);
    });

    it('reads the name, else the reference', () => {
        expect(measurementName({ name: ' N ', ref: 3 })).toBe('N');
        expect(measurementName({ name: ' ', ref: 3 })).toBe('3');
        expect(measurementName({})).toBe('');
    });

    it.each([[1e-7, 9, '0.0000001'], [1e21, 4, '1000000000000000000000'], [5, 4, '5'], [-0.00001, 4, '0'], [12.3456789, 4, '12.3457'], [NaN, 4, '0']])(
        'writes %j with up to %j decimals as %j', (n, d, expected) => {
            expect(plainNumber(n, d)).toBe(expected);
        });
});
