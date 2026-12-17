import { describe, it, expect } from 'vitest';
import { renderMarkdown, datasetFileUrls, SOURCE_LINE_ATTR } from './markdown';
import pathutils from '@/libs/ddb/pathutils';

describe('renderMarkdown', () => {
    it('renders Markdown to HTML', () => {
        expect(renderMarkdown('**b**')).toContain('<strong>b</strong>');
        expect(renderMarkdown('# Title')).toContain('<h1>Title</h1>');
    });

    describe('sourceLines', () => {
        const text = '# Title\n\nA paragraph\non two lines.\n\n- one\n- two\n\n```\ncode\n```\n\n---\n\n| a |\n|---|\n| 1 |\n';
        const lines = html => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll(`[${SOURCE_LINE_ATTR}]`)]
            .map(e => [e.tagName.toLowerCase(), Number(e.getAttribute(SOURCE_LINE_ATTR))]);

        it('names the source line each block starts on, through the sanitiser', () => {
            expect(lines(renderMarkdown(text, { sourceLines: true }))).toEqual([
                ['h1', 0], ['p', 2], ['ul', 5], ['li', 5], ['li', 6], ['code', 8], ['hr', 12],
                ['table', 14], ['thead', 14], ['tr', 14], ['tbody', 16], ['tr', 16]
            ]);
        });

        it('is off by default: the README, release notes and reports render as before', () => {
            expect(renderMarkdown(text)).not.toContain(SOURCE_LINE_ATTR);
            expect(renderMarkdown(text, { allowImages: false, sourceLines: true })).not.toContain(SOURCE_LINE_ATTR);
        });

        it('leaves an attribute written in the source as text', () => {
            const html = renderMarkdown('<p data-source-line="9" onclick="x()">hi</p>', { sourceLines: true });
            expect(html).not.toMatch(/<p data-source-line="9"/);
            expect(html).toContain('&lt;p');
        });
    });

    it('returns an empty string for no text', () => {
        expect(renderMarkdown('')).toBe('');
        expect(renderMarkdown(null)).toBe('');
        expect(renderMarkdown(undefined)).toBe('');
    });

    it('turns scripts and event handlers in the source into text, not elements', () => {
        const html = renderMarkdown('<script>alert(1)</script> <img src=x onerror="alert(1)"> text');
        expect(html).not.toMatch(/<(script|img)/);
        expect(html).toContain('&lt;script&gt;');
    });

    it('does not make a link of a javascript: address', () => {
        const html = renderMarkdown('[click](javascript:alert(1)) [ok](https://example.com)');
        expect(html).not.toMatch(/href="javascript:/);
        expect(html).toContain('href="https://example.com"');
    });

    it('keeps images by default', () => {
        expect(renderMarkdown('![logo](https://example.com/a.png)')).toContain('<img');
    });

    it('renders an image as its alt text when images are not allowed', () => {
        const html = renderMarkdown('before ![a <b>logo</b>](https://example.com/a.png) after', { allowImages: false });
        expect(html).not.toContain('<img');
        expect(html).not.toContain('example.com');
        expect(html).toContain('a &lt;b&gt;logo&lt;/b&gt;');
    });

    it('keeps links and formatting when images are not allowed', () => {
        const html = renderMarkdown('[docs](https://example.com) and *em*', { allowImages: false });
        expect(html).toContain('>docs</a>');
        expect(html).toContain('href="https://example.com"');
        expect(html).toContain('<em>em</em>');
    });

    it('opens the links of a text from outside in a new tab that cannot reach the Hub', () => {
        const html = renderMarkdown('[docs](https://example.com) <http://example.org/a>', { allowImages: false });
        const links = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a')];
        expect(links.map(a => a.getAttribute('href'))).toEqual(['https://example.com', 'http://example.org/a']);
        for (const a of links) {
            expect(a.getAttribute('target')).toBe('_blank');
            expect(a.getAttribute('rel')).toBe('noopener noreferrer');
        }
    });

    it('makes links of web addresses only in a text from outside', () => {
        const html = renderMarkdown('[mail](mailto:a@b.test) [here](/admin/users) [js](javascript:alert(1)) [ftp](ftp://x.test/f)',
            { allowImages: false });
        expect(html).not.toContain('<a');
    });

    it('leaves the links of the viewer as they were', () => {
        const html = renderMarkdown('[docs](https://example.com) [here](/admin/users)');
        expect(html).toContain('<a href="https://example.com">docs</a>');
        expect(html).toContain('<a href="/admin/users">here</a>');
    });
});

describe('the files a Markdown file of a dataset names', () => {
    const dataset = { downloadUrl: (path, { inline } = {}) => `/dl/${path.split('/').map(encodeURIComponent).join('/')}${inline ? '?inline=1' : ''}` };

    it('are next to the file, in its folder, or below it', () => {
        const resolve = datasetFileUrls(dataset, 'odm/README.md');
        expect(resolve('langley.png')).toBe('/dl/odm/langley.png?inline=1');
        expect(resolve('./images/a.jpg')).toBe('/dl/odm/images/a.jpg?inline=1');
        expect(resolve('../top.png')).toBe('/dl/top.png?inline=1');
        expect(datasetFileUrls(dataset, 'README.md')('langley.png')).toBe('/dl/langley.png?inline=1');
    });

    it('keep the place in the file and lose the query of the address', () => {
        const resolve = datasetFileUrls(dataset, 'README.md');
        expect(resolve('report.pdf?x=1#page=3')).toBe('/dl/report.pdf?inline=1#page=3');
    });

    it('are named by their plain path, whatever markdown-it encodes', () => {
        const html = renderMarkdown('![a](<my photo.png>) ![b](caf%C3%A9.png)', { resolveUrl: datasetFileUrls(dataset, 'README.md') });
        expect(html).toContain('src="/dl/my%20photo.png?inline=1"');
        expect(html).toContain('src="/dl/caf%C3%A9.png?inline=1"');
    });

    it('never leave the dataset', () => {
        const resolve = datasetFileUrls(dataset, 'odm/README.md');
        expect(resolve('../../etc/passwd')).toBeNull();
        expect(resolve('a/../../..')).toBeNull();
        expect(resolve('%E0%A4%A')).toBeNull();
    });

    it('leave web, site and page addresses of a link as they are', () => {
        const resolve = datasetFileUrls(dataset, 'odm/README.md');
        for (const url of ['https://example.com/a.png', '//cdn.test/a.png', '/r/org/ds', '#section', 'mailto:a@b.test']) {
            expect(resolve(url, 'link')).toBe(url);
            expect(resolve(url)).toBe(url);
        }
    });

    // An image from a host would load from a place the Hub does not control, and tell it who reads the file
    it('load an image from the dataset only: an image of a host or of the root of a site shows its description', () => {
        const resolve = datasetFileUrls(dataset, 'odm/README.md');
        for (const url of ['https://tracker.test/pixel.png', 'http://example.com/a.png', '//cdn.test/a.png', '/r/org/ds/a.png', 'data:image/png;base64,AAAA']) {
            expect(resolve(url, 'image')).toBeNull();
        }
        const html = renderMarkdown('![a <b>logo</b>](https://tracker.test/pixel.png) ![site](/orgs/x/logo) ![own](langley.png)',
            { resolveUrl: datasetFileUrls(dataset, 'README.md') });
        expect(html).not.toContain('tracker.test');
        expect(html).not.toContain('/orgs/x/logo');
        expect(html).toContain('a &lt;b&gt;logo&lt;/b&gt;');
        expect(html).toContain('src="/dl/langley.png?inline=1"');
        expect(html.match(/<img/g)).toHaveLength(1);
    });

    it('keep a link to a host, which opens only when clicked', () => {
        const html = renderMarkdown('[docs](https://example.com/docs)', { resolveUrl: datasetFileUrls(dataset, 'README.md') });
        expect(html).toContain('href="https://example.com/docs"');
    });

    it('still refuses a javascript: link and the HTML of the source', () => {
        const html = renderMarkdown('[x](javascript:alert(1)) <img src=x onerror=alert(1)>', { resolveUrl: datasetFileUrls(dataset, 'README.md') });
        expect(html).not.toMatch(/href="javascript:|<img/);
    });
});

describe('a relative path in a dataset', () => {
    it('resolves . and .. from a folder, and is null outside the dataset or at its root', () => {
        expect(pathutils.resolveRelative('', 'a/./b/../c')).toBe('a/c');
        expect(pathutils.resolveRelative('x/y', '../z')).toBe('x/z');
        expect(pathutils.resolveRelative('x', '../..')).toBeNull();
        expect(pathutils.resolveRelative('x', '..')).toBeNull();
    });
});
