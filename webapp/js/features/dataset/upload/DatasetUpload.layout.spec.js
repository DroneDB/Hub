/**
 * The layout of the upload progress dialog is CSS, which the tests cannot lay out: they read its rules. The dialog is
 * a column whose height is capped to the screen, and its list of files is the part that gives way when the summary
 * and the buttons under it (Close) need the room, so Close is never pushed past the end of the window.
 */
import { describe, it, expect } from 'vitest';
import { readSource, ruleOf } from '@/specs/cssSource';

const source = readSource(__dirname, 'DatasetUpload.vue');

describe('the upload progress dialog on a short screen', () => {
    it('caps its height to the visible height of the screen, as the window of a phone does', () => {
        expect(ruleOf(source, '#upload-dialog')).toMatch(/max-height:\s*80dvh/);
    });

    it('lets the list of files shrink: its height is a basis, not a fixed size, with a floor of its own', () => {
        const list = ruleOf(source, '#upload-dialog :deep(.upload-body)');
        expect(list).toMatch(/flex:\s*0 1 22rem/);
        expect(list).toMatch(/min-height:\s*6rem/);
    });

    it('does not shrink the footer, which holds the summary and Close', () => {
        const view = readSource(__dirname, 'UploadQueueView.vue');
        expect(ruleOf(view, '.upload-footer')).toMatch(/flex-shrink:\s*0/);
    });
});
