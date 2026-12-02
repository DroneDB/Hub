/**
 * A rendered Markdown file (the Markdown viewer, the result side of the Markdown editor) has one
 * stylesheet, css/_markdown-content.scss, and its headings get smaller from level 1 to level 6.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { readSource, ruleOf } from './cssSource';

const CSS = path.resolve(__dirname, '../../css');
const variables = readSource(CSS, '_variables.scss');
const content = readSource(CSS, '_markdown-content.scss');

/** The size in rem of a --ddb-font-size-* token */
const tokenRem = name => {
    const m = new RegExp(`--ddb-font-size-${name}:\\s*([\\d.]+)rem`).exec(variables);
    return m ? Number(m[1]) : NaN;
};
/** The size in rem of a heading of the rendered Markdown */
const headingRem = level => {
    const rule = [`h${level}`, ...(level >= 4 ? ['h4, h5, h6'] : [])].map(s => ruleOf(content, `    ${s}`)).find(Boolean) ?? '';
    const m = /font-size:\s*var\(--ddb-font-size-([a-z]+)\)/.exec(rule);
    return m ? tokenRem(m[1]) : NaN;
};

describe('the rendered Markdown', () => {
    it('is styled once, in the app stylesheet', () => {
        expect(readSource(CSS, 'app.scss')).toMatch(/@use 'markdown-content';/);
        const viewer = readSource(path.resolve(__dirname, '../features/viewers/markdown'), 'MarkdownViewer.vue');
        expect(viewer).toMatch(/class="md-content"/);
        expect(viewer).not.toMatch(/:deep\(h1\)/);
    });

    it('has headings that get smaller from level 1 to level 6, none larger than the title', () => {
        const sizes = [1, 2, 3, 4, 5, 6].map(headingRem);
        sizes.forEach(s => expect(s).toBeGreaterThan(0));
        expect(sizes[0]).toBe(tokenRem('title'));
        for (let i = 1; i < sizes.length; i++) expect(sizes[i], `h${i + 1}`).toBeLessThanOrEqual(sizes[i - 1]);
        expect(sizes[1]).toBeLessThan(sizes[0]);
        expect(sizes[2]).toBeLessThan(sizes[1]);
    });
});
