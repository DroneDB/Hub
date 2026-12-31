import { describe, it, expect } from 'vitest';
import { showFrom, columnFrom, stackedFrom, stackedCell, stackedColumn, STACK_BELOW, STACKED_TABLE_CLASS, STACKED_MEDIA_QUERY, sortableHeaderPt, BREAKPOINT_PX, WIDE_MEDIA_QUERY, XWIDE_MEDIA_QUERY, breakAfterHyphens, breakAfterPathSeparators, breakInAddress, breakInFileName } from './responsiveColumns';

describe('responsiveColumns', () => {
    it('hides a cell below the breakpoint and shows it as a table cell from it up', () => {
        expect(showFrom('sm')).toBe('d-none d-sm-table-cell');
        expect(showFrom('md')).toBe('d-none d-md-table-cell');
        expect(showFrom('lg')).toBe('d-none d-lg-table-cell');
        expect(showFrom('xl')).toBe('d-none d-xl-table-cell');
        expect(showFrom('xxl')).toBe('d-none d-xxl-table-cell');
    });

    it('gives a Column the same classes for its header and its body', () => {
        expect(columnFrom('lg')).toEqual({ headerClass: 'd-none d-lg-table-cell', bodyClass: 'd-none d-lg-table-cell' });
    });

    it('refuses a breakpoint Bootstrap does not have, which would hide the column on every screen', () => {
        expect(() => showFrom(/** @type {any} */ ('xs'))).toThrow('Unknown breakpoint: xs');
        expect(() => columnFrom(/** @type {any} */ ('medium'))).toThrow('Unknown breakpoint: medium');
    });
});

describe('responsiveColumns: stacked cards', () => {
    it('has the media query of the card renderer, below 576 px', () => {
        expect(STACKED_MEDIA_QUERY).toBe('(max-width: 575.98px)');
    });

    it('takes a sortable header out of the tab order only while the table is cards', () => {
        expect(sortableHeaderPt(true)).toEqual({ headerCell: { tabindex: '-1' } });
        expect(sortableHeaderPt(false)).toEqual({});
    });

    it('stacks below sm, the 576 px of the phone layout', () => {
        expect(STACK_BELOW).toBe('sm');
        expect(BREAKPOINT_PX[STACK_BELOW]).toBe(576);
        expect(STACKED_TABLE_CLASS).toBe('stacked-table');
    });

    it('keeps a cell on every phone card and joins it to the table at its breakpoint', () => {
        expect(stackedFrom()).toBe('stack-col');
        expect(stackedFrom('sm')).toBe('stack-col');
        expect(stackedFrom('md')).toBe('stack-col stack-col-md');
        expect(stackedFrom('xxl')).toBe('stack-col stack-col-xxl');
        expect(() => stackedFrom(/** @type {any} */ ('xs'))).toThrow('Unknown breakpoint: xs');
    });

    it('labels a cell for the card, or leaves it unlabelled', () => {
        expect(stackedCell('Email', 'lg')).toEqual({ class: 'stack-col stack-col-lg', 'data-label': 'Email' });
        expect(stackedCell(undefined)).toEqual({ class: 'stack-col' });
    });

    it('gives a Column its classes and the label of its body cell', () => {
        expect(stackedColumn('Email', 'lg')).toEqual({
            headerClass: 'stack-col stack-col-lg', bodyClass: 'stack-col stack-col-lg', pt: { bodyCell: { 'data-label': 'Email' } }
        });
        expect(stackedColumn(undefined, undefined, { style: 'text-align: center' }).pt.bodyCell).toEqual({ style: 'text-align: center' });
    });

    it('breaks a slug after its hyphens, never inside a word', () => {
        expect(breakAfterHyphens('my-org-x')).toEqual(['my-', 'org-', 'x']);
        expect(breakAfterHyphens('long-organization-name--2')).toEqual(['long-', 'organization-', 'name--', '2']);
        expect(breakAfterHyphens('acme')).toEqual(['acme']);
        expect(breakAfterHyphens('')).toEqual([]);
    });

    it('cuts a path after each folder separator, / or \\, never inside a name', () => {
        expect(breakAfterPathSeparators('odm_texturing_25d/odm_textured_model_geo.obj')).toEqual(['odm_texturing_25d/', 'odm_textured_model_geo.obj']);
        expect(breakAfterPathSeparators('C:\\data\\a-b.tif')).toEqual(['C:\\', 'data\\', 'a-b.tif']);
        expect(breakAfterPathSeparators('/a//b/')).toEqual(['/', 'a//', 'b/']);
        expect(breakAfterPathSeparators('model.obj')).toEqual(['model.obj']);
        expect(breakAfterPathSeparators(null)).toEqual([]);
    });

    it('breaks a file name after its _ . - and folder separators, never inside a word', () => {
        expect(breakInFileName('Missing: dsm_aligned.tif')).toEqual(['Missing: dsm_', 'aligned.', 'tif']);
        expect(breakInFileName('odm_dem/dsm-v2.tif')).toEqual(['odm_', 'dem/', 'dsm-', 'v2.', 'tif']);
        expect(breakInFileName('a\\b__c')).toEqual(['a\\', 'b__', 'c']);
        expect(breakInFileName('orthophoto')).toEqual(['orthophoto']);
        expect(breakInFileName(undefined)).toEqual([]);
    });

    it('breaks an e-mail address after its @ and dots, never inside a word', () => {
        expect(breakInAddress('kim.lee@mail-1.example.com')).toEqual(['kim.', 'lee@', 'mail-1.', 'example.', 'com']);
    });
});

describe('responsiveColumns: the wide screens', () => {
    it('has the wide breakpoint at 1600 px and xwide at 2560 px, above Bootstrap\'s xxl of 1400 px', () => {
        expect(BREAKPOINT_PX.xxl).toBe(1400);
        expect(BREAKPOINT_PX.wide).toBe(1600);
        expect(BREAKPOINT_PX.xwide).toBe(2560);
        expect(Object.keys(BREAKPOINT_PX)).toEqual(['sm', 'md', 'lg', 'xl', 'xxl', 'wide', 'xwide']);
    });

    it('has the media queries of a wide and a very wide screen', () => {
        expect(WIDE_MEDIA_QUERY).toBe('(min-width: 1600px)');
        expect(XWIDE_MEDIA_QUERY).toBe('(min-width: 2560px)');
    });

    it('shows a column from wide or xwide with the classes of css/app.scss', () => {
        expect(showFrom('wide')).toBe('d-none d-wide-table-cell');
        expect(showFrom('xwide')).toBe('d-none d-xwide-table-cell');
        expect(columnFrom('xwide')).toEqual({ headerClass: 'd-none d-xwide-table-cell', bodyClass: 'd-none d-xwide-table-cell' });
        expect(stackedFrom('wide')).toBe('stack-col stack-col-wide');
        expect(stackedFrom('xwide')).toBe('stack-col stack-col-xwide');
    });
});
