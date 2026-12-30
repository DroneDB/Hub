/**
 * The dialogs about the Views and Reports groups name each button with the icon the user sees on it: the icons are
 * those of the buttons and menu items of the map viewer, the report page and the groups.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
    SAVED_VIEWS_INFO, REPORTS_INFO, SHARED_SAVED_VIEWS_INFO, SHARED_REPORTS_INFO, BUTTON_ICONS, GROUP_ACTION_ICONS
} from './datasetGroupInfo';
import { SAVE_NEW_VIEW_ICON } from './glyphs';

const source = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');

// The buttons a line names: { label, icon }
const buttons = info => info.sections.flatMap(s => [s.text, ...(s.items || [])])
    .filter(Array.isArray).flat().filter(part => typeof part === 'object');

describe('the dialogs about views and reports', () => {
    it('name the buttons that make and use a view and a report, with their icons', () => {
        const views = Object.fromEntries(buttons(SAVED_VIEWS_INFO).map(b => [b.label, b.icon]));
        expect(Object.keys(views)).toEqual(expect.arrayContaining(['Add layer', 'Save view', 'Save as view', 'Open', 'Copy Link', 'Rename', 'Delete']));
        const reports = Object.fromEntries(buttons(REPORTS_INFO).map(b => [b.label, b.icon]));
        expect(Object.keys(reports)).toEqual(expect.arrayContaining(['New report', 'Report', 'Create report', 'Open', 'Copy Link', 'Edit',
            'Duplicate', 'Delete', 'Download PDF', 'Publish PDF']));
        expect(reports['New report']).toBe(GROUP_ACTION_ICONS.add);
    });

    it('name no button to share or to copy a link to who came by a share link', () => {
        for (const info of [SHARED_SAVED_VIEWS_INFO, SHARED_REPORTS_INFO]) {
            expect(buttons(info).map(b => b.label)).not.toEqual(expect.arrayContaining(['Share']));
            expect(buttons(info).map(b => b.label)).not.toEqual(expect.arrayContaining(['Copy Link']));
        }
    });

    it('show the icons the buttons of the map viewer and the report page have', () => {
        expect(source('features/viewers/map/AddLayerButton.vue')).toMatch(new RegExp(`<i class="${BUTTON_ICONS.addLayer}" /> Add layer`));
        const toolbar = source('features/viewers/map/MapToolbar.vue');
        // Save view and Save as new view are buttons of the toolbar, or items of its View actions menu on a narrow map
        expect(toolbar).toMatch(/aria-label="Save view"[^>]*>\s*<i :class="saving \? BUSY_ICON : VIEWS_ICON"/);
        expect(toolbar).toMatch(/aria-label="Save as new view"[^>]*>\s*<i :class="saving \? BUSY_ICON : SAVE_NEW_VIEW_ICON"/);
        expect(BUTTON_ICONS.saveAsNewView).toBe(SAVE_NEW_VIEW_ICON);
        expect(toolbar).toContain('aria-label="View actions"');
        expect(toolbar).toMatch(/aria-label="Report"[^>]*>\s*<i :class="REPORT_ICON" \/>/);
        expect(toolbar).toMatch(/aria-label="Save as view"[^>]*>\s*<i :class="VIEWS_ICON" \/>/);
        const exportButtons = source('features/reports/ReportExport.vue');
        expect(exportButtons).toContain(`icon="${BUTTON_ICONS.downloadPdf}" label="Download PDF"`);
        expect(exportButtons).toContain(`icon="${BUTTON_ICONS.publishPdf}" label="Publish PDF"`);
    });
});
