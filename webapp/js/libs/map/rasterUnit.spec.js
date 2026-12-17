/**
 * Raster Analysis shows metres only for an elevation model, a raster's own unit otherwise, and no
 * unit for raw values.
 */
import { describe, it, expect } from 'vitest';
import {
    isElevationRaster, rasterValueUnit, rasterValueParts, rasterUnitSymbol, thermalBandUnit, thermalFormulaOfUnit, thermalUnitOfFormula,
    THERMAL_UNIT_OPTIONS, layerValueOptions
} from './rasterUnit';

// As libddb's raster value info answers them
const DSM = { bandCount: 1, dataType: 'Float32', isThermal: false, unit: '' };
// odx/hat-creek: an airborne thermal mosaic of raw digital numbers, with an alpha band
const THERMAL_MOSAIC = { bandCount: 2, dataType: 'UInt16', isThermal: false, unit: '' };

describe('isElevationRaster', () => {
    it('is one band of floating point or signed integer samples', () => {
        expect(isElevationRaster(DSM)).toBe(true);
        for (const dataType of ['Float64', 'Int16', 'Int32']) expect(isElevationRaster({ ...DSM, dataType })).toBe(true);
    });

    it('is not a raster of unsigned samples, of more bands, a thermal one or one not known', () => {
        expect(isElevationRaster(THERMAL_MOSAIC)).toBe(false);
        expect(isElevationRaster({ ...THERMAL_MOSAIC, bandCount: 1 })).toBe(false);
        expect(isElevationRaster({ ...DSM, bandCount: 3 })).toBe(false);
        expect(isElevationRaster({ ...DSM, isThermal: true })).toBe(false);
        expect(isElevationRaster({ unit: '' })).toBe(false);
        expect(isElevationRaster(null)).toBe(false);
    });

    // A vegetation index is the same kind of file (NDVI.tif of DJI Terra and Pix4Dfields: Float32, one band, no unit):
    // the range of the values tells it, and the name of the file where the range does not
    const INDEX = { ...DSM, valueMin: 0.106, valueMax: 0.959 };
    const HILL = { ...DSM, valueMin: 154.72, valueMax: 168.83 };
    it.each([
        ['an index, by its values', INDEX, 'index/NDVI.data.tif', false],
        ['an index under a name that says nothing', INDEX, 'field 3.tif', false],
        ['an index with outliers, by its name', { ...DSM, valueMin: -191, valueMax: 4.2 }, 'flight_GNDVI.tif', false],
        ['an index without bounds, by its name', { ...DSM, valueMin: 0.4, valueMax: 7.5 }, 'terra/index_map/evi2.tif', false],
        ['an elevation model, by its values', HILL, 'odm_dem/dtm.tif', true],
        ['an elevation model under a name that says nothing', HILL, 'site.tif', true],
        ['flat ground at sea level, by its name', { ...DSM, valueMin: -0.4, valueMax: 0.9 }, 'odm_dem/dsm.tif', true],
        ['flat ground at sea level in a numbered file', { ...DSM, valueMin: 0.1, valueMax: 0.8 }, 'beach_DTM2.tif', true],
        ['an elevation model of a folder named as an index', HILL, 'ndvi/site.tif', true],
        ['an elevation model whose name has a word that only begins as one of an index', HILL, 'levi_ndvia.tif', true],
        ['a file named as both, by its values: an index', INDEX, 'dsm_ndvi.tif', false],
        ['a file named as both, by its values: an elevation model', HILL, 'dsm_ndvi.tif', true],
        ['an elevation model whose range is not known', DSM, undefined, true]
    ])('tells %s', (_, info, path, elevation) => {
        expect(isElevationRaster(info, path)).toBe(elevation);
        expect(rasterValueUnit(info, path)).toBe(elevation ? 'm' : '');
    });
});

describe('rasterValueUnit', () => {
    it('is metres for an elevation model without a unit, and its own unit when it has one', () => {
        expect(rasterValueUnit(DSM)).toBe('m');
        expect(rasterValueUnit({ ...DSM, unit: 'ft' })).toBe('ft');
    });

    it('is none for raw values, and the own unit of any other raster', () => {
        expect(rasterValueUnit(THERMAL_MOSAIC)).toBe('');
        expect(rasterValueUnit({ ...THERMAL_MOSAIC, unit: 'W/m²' })).toBe('W/m²');
        expect(rasterValueUnit(null)).toBe('');
    });
});

// One format of a raster value, {value, unit, text}; it does not convert
describe('rasterValueParts', () => {
    it('writes a temperature with one decimal and the normalised symbol after a space', () => {
        expect(rasterValueParts(29.06, 'Celsius')).toEqual({ value: 29.1, unit: '°C', text: '29.1 °C' });
        expect(rasterValueParts(29, 'C').text).toBe('29.0 °C');
        expect(rasterValueParts(293.15, 'K').text).toBe('293.2 K');
        expect(rasterValueParts(293.15, 'kelvin')).toMatchObject({ value: 293.2, unit: 'K' });
        expect(rasterValueParts(84.2, 'Fahrenheit').text).toBe('84.2 °F');
        expect(rasterValueParts(-0.04, '°C').text).toBe('0.0 °C');
    });

    it('does not convert: the value is the number it was given', () => {
        expect(rasterValueParts(20, 'K').text).toBe('20.0 K');
        expect(rasterValueParts(20, '°F').text).toBe('20.0 °F');
    });

    it('writes an elevation with two decimals and any other value with up to three', () => {
        expect(rasterValueParts(216, 'm').text).toBe('216.00 m');
        expect(rasterValueParts(-6.3, 'ft').text).toBe('-6.30 ft');
        expect(rasterValueParts(0.12345, 'NDVI')).toEqual({ value: 0.123, unit: 'NDVI', text: '0.123 NDVI' });
        expect(rasterValueParts(145, '').text).toBe('145');
        expect(rasterValueParts(145, null)).toEqual({ value: 145, unit: '', text: '145' });
        expect(rasterValueParts(12.5, 'W/m²').text).toBe('12.5 W/m²');
    });

    it('takes the decimals that were asked for', () => {
        expect(rasterValueParts(1.23456, 'm', { digits: 4 }).text).toBe('1.2346 m');
    });

    it('is the placeholder without a number, and keeps values that are already text', () => {
        expect(rasterValueParts(null, '°C')).toEqual({ value: null, unit: '', text: '–' });
        expect(rasterValueParts(NaN, '°C', { placeholder: 'n/d' }).text).toBe('n/d');
        expect(rasterValueParts('1, 2, 3', 'm').text).toBe('1, 2, 3 m');
    });
});

describe('rasterUnitSymbol', () => {
    it('writes a temperature unit as its symbol, and any other as it is', () => {
        expect(['Celsius', 'celsius', 'C', 'degC', ' °C '].map(rasterUnitSymbol)).toEqual(['°C', '°C', '°C', '°C', '°C']);
        expect(['Kelvin', 'k', 'K'].map(rasterUnitSymbol)).toEqual(['K', 'K', 'K']);
        expect(['Fahrenheit', 'F', '°F'].map(rasterUnitSymbol)).toEqual(['°F', '°F', '°F']);
        expect(rasterUnitSymbol('m')).toBe('m');
        expect(rasterUnitSymbol(undefined)).toBe('');
    });
});

// The thermal units: the unit of the band, and the formula of ddb that gives the values in a unit
describe('thermal units', () => {
    it('names the formula of a unit, as the files and libddb write it', () => {
        expect(thermalFormulaOfUnit('K')).toBe('KELVIN');
        expect(thermalFormulaOfUnit('kelvin')).toBe('KELVIN');
        expect(thermalFormulaOfUnit('Celsius')).toBe('CELSIUS');
        expect(thermalFormulaOfUnit('°C')).toBe('CELSIUS');
        expect(thermalFormulaOfUnit('degF')).toBe('FAHRENHEIT');
        expect(thermalFormulaOfUnit('m')).toBe('');
        expect(thermalFormulaOfUnit('')).toBe('');
        expect(thermalFormulaOfUnit(undefined)).toBe('');
    });

    it('names the unit of a formula, and none for an index', () => {
        expect(thermalUnitOfFormula('CELSIUS')).toBe('°C');
        expect(thermalUnitOfFormula('KELVIN')).toBe('K');
        expect(thermalUnitOfFormula('FAHRENHEIT')).toBe('°F');
        expect(thermalUnitOfFormula('NDVI')).toBe('');
        expect(thermalUnitOfFormula(undefined)).toBe('');
        expect(THERMAL_UNIT_OPTIONS.map(o => o.formula)).toEqual(['CELSIUS', 'KELVIN', 'FAHRENHEIT']);
    });

    it('is the unit of the band for a thermal raster whose values are temperatures', () => {
        expect(thermalBandUnit({ isThermal: true, isDirectValue: true, unit: 'K' })).toBe('K');
        expect(thermalBandUnit({ isThermal: true, unit: 'K' })).toBe('K');
        expect(thermalBandUnit({ isThermal: true, isDirectValue: true, unit: 'Celsius' })).toBe('°C');
        expect(thermalBandUnit({ isThermal: true, calibration: {}, unit: '' })).toBe('°C');
    });

    it('is none for raw counts, for a raster that is not thermal and for a unit that is not a temperature', () => {
        expect(thermalBandUnit({ isThermal: true, isDirectValue: false, unit: '°C' })).toBe('');
        expect(thermalBandUnit({ isThermal: false, unit: 'K' })).toBe('');
        expect(thermalBandUnit({ isThermal: true, isDirectValue: true, unit: 'dN' })).toBe('');
        expect(thermalBandUnit(null)).toBe('');
    });
});

// The value calls of a layer (value info, point, area, profile, contours) read it as it is styled
describe('layerValueOptions', () => {
    it('has the NoData value and the thermal formula of the style of the layer', () => {
        expect(layerValueOptions({ formula: 'KELVIN', colormap: 'ironbow', rescale: '280,310', nodata: 0 }))
            .toEqual({ nodata: 0, formula: 'KELVIN' });
        expect(layerValueOptions({ formula: 'FAHRENHEIT' })).toEqual({ nodata: undefined, formula: 'FAHRENHEIT' });
    });

    it('has no formula for an index or for a layer without style, and no NoData value when none was typed', () => {
        expect(layerValueOptions({ formula: 'NDVI', nodata: '' })).toEqual({ nodata: undefined });
        expect(layerValueOptions(null)).toEqual({ nodata: undefined });
        expect(layerValueOptions(undefined)).toEqual({ nodata: undefined });
    });
});
