/**
 * What the brand suites share: PNG files made in memory, the contrast of what the browser draws, and requests with a
 * Host header of one's own (fetch does not take one).
 */
import http from 'node:http';
import zlib from 'node:zlib';

/** A PNG of one colour, `width` x `height`. */
export function png(width, height, [r, g, b] = [200, 30, 90]) {
    const crc = bytes => {
        let c = ~0;
        for (const byte of bytes) {
            c ^= byte;
            for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
        }
        return ~c >>> 0;
    };
    const chunk = (type, data) => {
        const head = Buffer.alloc(4);
        head.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type), data]);
        const tail = Buffer.alloc(4);
        tail.writeUInt32BE(crc(body));
        return Buffer.concat([head, body, tail]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2], 8);
    const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
        chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(line)))), chunk('IEND', Buffer.alloc(0))
    ]);
}

/** One request to the address of `url` that says `host`: the status, the headers and the text of the answer. */
export function rawRequest(url, { host, method = 'GET', headers = {}, body } = {}) {
    const target = new URL(url);
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: target.hostname.endsWith('.localhost') ? '127.0.0.1' : target.hostname, port: target.port,
            path: target.pathname + target.search, method, headers: { ...headers, host: host ?? target.host }
        }, res => {
            const chunks = [];
            res.on('data', d => chunks.push(d));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.end(body);
    });
}

/**
 * The contrast of what is on the screen. `text`: every visible text of an enabled element with less than 4.5:1 (3:1 for
 * large text) on the colours behind it; `controls`: every filled button whose fill and edge both have less than 3:1 with
 * the page behind it. Text over an image, a video or a canvas is left out: its background is not a colour.
 */
export function measureContrast(page, scope = 'body') {
    return page.evaluate(selector => {
        const parse = value => {
            const m = /rgba?\(([^)]+)\)/.exec(value);
            if (m) {
                const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
                return { r, g, b, a };
            }
            const c = /color\(srgb ([^)]+)\)/.exec(value);
            if (!c) return null;
            const [r, g, b, a = 1] = c[1].split(/[ /]+/).filter(Boolean).map(Number);
            return { r: r * 255, g: g * 255, b: b * 255, a };
        };
        const over = (top, under) => ({
            r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a),
            b: top.b * top.a + under.b * (1 - top.a), a: 1
        });
        const luminance = ({ r, g, b }) => [r, g, b].reduce((sum, v, i) => {
            const s = v / 255;
            return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
        }, 0);
        const ratio = (a, b) => {
            const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
            return (x + 0.05) / (y + 0.05);
        };
        const hex = ({ r, g, b }) => `#${[r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
        const behind = element => {
            const layers = [];
            for (let e = element; e; e = e.parentElement) {
                if (e.matches('canvas, video, img, .ol-viewport')) return null;
                const style = getComputedStyle(e);
                if (style.backgroundImage.includes('url(')) return null;
                const color = parse(style.backgroundColor);
                if (color && color.a > 0) {
                    layers.push(color);
                    if (color.a === 1) break;
                }
            }
            let result = parse(getComputedStyle(document.body).backgroundColor);
            if (!result || result.a === 0) result = { r: 255, g: 255, b: 255, a: 1 };
            for (const layer of layers.reverse()) result = over(layer, result);
            return result;
        };
        const visible = element => {
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            if (box.width < 2 || box.height < 2 || style.visibility !== 'visible') return false;
            for (let e = element; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) < 0.99) return false;
            return box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
                && !element.closest('.visually-hidden, .sr-only, [aria-hidden="true"], :disabled, .p-disabled, [aria-disabled="true"]');
        };
        const name = element => `${element.tagName.toLowerCase()}.${String(element.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}`;
        const root = document.querySelector(selector) ?? document.body;
        const text = [], controls = [];
        for (const element of [root, ...root.querySelectorAll('*')]) {
            const own = [...element.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
            const value = element.matches('input:not([type=checkbox], [type=radio], [type=file], [type=hidden]), textarea') ? element.value : '';
            if ((!own && !value) || !visible(element)) continue;
            const background = behind(element);
            if (!background) continue;
            const style = getComputedStyle(element);
            const color = over(parse(style.color), background);
            const size = parseFloat(style.fontSize);
            const min = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
            const found = ratio(color, background);
            if (found < min - 0.02) text.push(`${name(element)} "${(own || value).slice(0, 40)}" ${hex(color)} on ${hex(background)} = ${found.toFixed(2)}`);
        }
        // The buttons that the accent colour fills: the neutral and the red ones look the same with and without a brand
        for (const button of root.querySelectorAll('.p-button:not(.p-button-secondary, .p-button-danger, .p-button-warn, .p-button-text, .p-button-link, .p-button-outlined, .p-togglebutton)')) {
            if (!visible(button) || !button.parentElement) continue;
            const style = getComputedStyle(button);
            const fill = parse(style.backgroundColor);
            const page = behind(button.parentElement);
            if (!page || !fill || fill.a < 0.5) continue;
            const edge = parse(style.borderTopColor);
            const best = Math.max(ratio(over(fill, page), page), edge && edge.a > 0 && parseFloat(style.borderTopWidth) > 0 ? ratio(over(edge, page), page) : 0);
            if (best < 2.98) controls.push(`${name(button)} "${button.textContent.trim().slice(0, 30)}" fill ${hex(fill)} on ${hex(page)} = ${best.toFixed(2)}`);
        }
        return { text, controls };
    }, scope);
}

/** Moves the focus with Tab `steps` times and reports every focused element whose focus ring is missing or below 3:1. */
export async function weakFocusRings(page, steps = 12) {
    const weak = [];
    let visited = 0;
    for (let i = 0; i < steps; i++) {
        await page.keyboard.press('Tab');
        await page.waitForTimeout(250);
        const found = await page.evaluate(() => {
            const element = document.activeElement;
            if (!element || element === document.body) return null;
            const parse = value => (/rgba?\(([^)]+)\)/.exec(value)?.[1].split(/[ ,/]+/).filter(Boolean).map(Number)) ?? null;
            const luminance = ([r, g, b]) => [r, g, b].reduce((sum, v, i) => {
                const s = v / 255;
                return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
            }, 0);
            let page = null;
            for (let e = element.parentElement; e && !page; e = e.parentElement) {
                const color = parse(getComputedStyle(e).backgroundColor);
                if (color && (color[3] ?? 1) > 0.9) page = color;
            }
            page ??= parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255];
            // The ring can be on the element, or on the box of a check box or a group around an input
            const candidates = [element, element.nextElementSibling, element.parentElement].filter(Boolean);
            let best = 0, described = 'none';
            for (const candidate of candidates) {
                const style = getComputedStyle(candidate);
                const colors = [];
                if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) colors.push(style.outlineColor);
                if (style.boxShadow !== 'none') colors.push(...style.boxShadow.match(/rgba?\([^)]+\)/g) ?? []);
                if (candidate.matches('input, textarea, .p-select, .p-inputgroup')) colors.push(style.borderTopColor);
                for (const value of colors) {
                    const color = parse(value);
                    if (!color || (color[3] ?? 1) < 0.5) continue;
                    const [x, y] = [luminance(color), luminance(page)].sort((p, q) => q - p);
                    if ((x + 0.05) / (y + 0.05) > best) {
                        best = (x + 0.05) / (y + 0.05);
                        described = value;
                    }
                }
            }
            return best < 2.98 ? `${element.tagName}.${element.className} "${(element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 30)}" ring ${described} = ${best.toFixed(2)}` : null;
        });
        if (found) weak.push(found);
        if (await page.evaluate(() => document.activeElement !== document.body)) visited++;
    }
    if (!visited) weak.push('Tab reached nothing');
    return weak;
}
