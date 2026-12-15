// @ts-check
/**
 * The style of a CAD feature, from the GDAL feature style string the build keeps in the OGR_STYLE field of every
 * entity of a drawing, e.g. `PEN(c:#ff0000,w:2px)`, `BRUSH(fc:#00ff00)` or
 * `LABEL(f:"Arial",t:"A1, 80 m2",p:5,s:0.8g,a:30,dx:0.2g,dy:0g,c:#ff00ff)`. One reading of that string for the map
 * (OpenLayers styles, libs/map/cadMapStyle) and for the 3D scene (Giro3D styles, below), and the rules of size
 * and anchor the two share. Pure: nothing here draws.
 *
 * The string is data from a file, so a string that cannot be read gives no style (null) and never an exception: an
 * empty one, a longer one than MAX_STYLE_LENGTH, an unterminated quote or parenthesis, a tool that is not a name
 * followed by a parenthesis. A parameter whose value cannot be read (a colour that is not #rrggbb) is skipped, and
 * a tool GDAL knows but the drawing does not use (SYMBOL, VECTOR) is ignored.
 */

/** The field of an entity of a CAD drawing that holds its style string. */
export const STYLE_FIELD = 'OGR_STYLE';

/** A longer style string is not read: no CAD entity writes one, and it bounds the work a file can ask for. */
export const MAX_STYLE_LENGTH = 4096;

/** Text smaller than this on the screen (CSS px) is not drawn: it cannot be read and costs time. */
export const MIN_TEXT_PX = 4;

/** The height of a text (CSS px) when its size is not known: it has no size, or the drawing has no unit in metres. */
export const DEFAULT_TEXT_PX = 12;

/** The opacity of a BRUSH fill: the lines and the drawing of the map stay readable through it. */
export const FILL_OPACITY = 0.5;

// The radius of the sphere of Web Mercator, in metres
const EARTH_RADIUS = 6378137;

// Size units besides `g` (the units of the drawing), in CSS px. GDAL reads px as 1/96 inch.
const CSS_PX_PER_UNIT = Object.freeze({ px: 1, pt: 96 / 72, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 });

/**
 * @typedef {{ value: number, unit: 'g' | 'px' | 'pt' | 'mm' | 'cm' | 'in' }} Size  `g` is the unit of the coordinates of the drawing
 * @typedef {{ hex: string, alpha: number }} Paint  hex is #rrggbb in lower case, alpha 0 to 1
 * @typedef {{ color: Paint | null, width: Size | null }} Pen
 * @typedef {{ color: Paint }} Brush
 * @typedef {{ text: string, size: Size | null, angle: number, anchor: number, dx: Size | null, dy: Size | null, color: Paint | null }} Label
 * @typedef {{ pen: Pen | null, brush: Brush | null, label: Label | null }} CadStyle
 */

// What follows the closing quote of a value: the next parameter, or the parenthesis that ends the tool
const AFTER_CLOSING_QUOTE = /\s*(?:,\s*[A-Za-z0-9_]+\s*:|\)\s*(?:;|$))/y;

/** Whether the quote at `quote` closes a value (a backslash before it is then part of the text). @param {string} text @param {number} quote */
function closesValue(text, quote) {
    AFTER_CLOSING_QUOTE.lastIndex = quote + 1;
    return AFTER_CLOSING_QUOTE.test(text);
}

/**
 * The tools of a style string with their parameters, or null when the string is not well formed.
 * Quoted values are in double quotes; GDAL writes a quote of the text as \" and any other backslash as it is (the DXF
 * reader escapes the quotes only, not the backslashes), so a text that ends in a backslash ends in \" as well: a \" that
 * is followed by what ends a tool (the next parameter, or the closing parenthesis) is the end of the text.
 * @param {string} text
 * @returns {Array<{ name: string, params: Map<string, string> }> | null}
 */
function readTools(text) {
    const tools = [];
    const end = text.length;
    let i = 0;
    const skipSpace = () => { while (i < end && /\s/.test(text[i])) i++; };
    while (true) {
        skipSpace();
        if (i >= end) return tools;
        const name = /^[A-Za-z_]+/.exec(text.slice(i, i + 32))?.[0];
        if (!name) return null;
        i += name.length;
        skipSpace();
        if (text[i++] !== '(') return null;
        const params = new Map();
        while (true) {
            skipSpace();
            if (text[i] === ')') { i++; break; }
            const key = /^[A-Za-z0-9_]+/.exec(text.slice(i, i + 32))?.[0];
            if (!key) return null;
            i += key.length;
            skipSpace();
            if (text[i++] !== ':') return null;
            skipSpace();
            let value = '';
            if (text[i] === '"') {
                i++;
                while (i < end && text[i] !== '"') {
                    if (text[i] === '\\' && text[i + 1] === '"' && !closesValue(text, i + 1)) { value += '"'; i += 2; } else value += text[i++];
                }
                if (i >= end) return null;
                i++;
            } else {
                const start = i;
                while (i < end && text[i] !== ',' && text[i] !== ')') i++;
                value = text.slice(start, i).trim();
            }
            skipSpace();
            if (!params.has(key.toLowerCase())) params.set(key.toLowerCase(), value);
            if (text[i] === ',') i++;
            else if (text[i] !== ')') return null;
        }
        skipSpace();
        if (i < end) {
            if (text[i] !== ';') return null;
            i++;
        }
        tools.push({ name: name.toUpperCase(), params });
    }
}

/** @param {string | undefined} value  `#rrggbb` or `#rrggbbaa` @returns {Paint | null} */
function readPaint(value) {
    const match = value === undefined ? null : /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
    if (!match) return null;
    return { hex: `#${match[1].toLowerCase()}`, alpha: match[2] ? parseInt(match[2], 16) / 255 : 1 };
}

/** @param {string | undefined} value  a number with the unit of GDAL, `g` when it has none @returns {Size | null} */
function readSize(value) {
    const match = value === undefined ? null : /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(g|px|pt|mm|cm|in)?$/i.exec(value);
    if (!match) return null;
    return { value: Number(match[1]), unit: /** @type {Size['unit']} */ (match[2] ? match[2].toLowerCase() : 'g') };
}

/** @param {string | undefined} value @returns {number | null} */
function readNumber(value) {
    const size = readSize(value);
    return size && size.unit === 'g' ? size.value : null;
}

/** @param {Map<string, string>} params @returns {Pen} */
const readPen = params => ({ color: readPaint(params.get('c')), width: readSize(params.get('w')) });

/** @param {Map<string, string>} params @returns {Brush | null} */
function readBrush(params) {
    const color = readPaint(params.get('fc'));
    return color ? { color } : null;
}

/** @param {Map<string, string>} params @returns {Label | null} */
function readLabel(params) {
    const text = params.get('t');
    // A label with no text has nothing to draw, so it is no label
    if (text === undefined) return null;
    const anchor = readNumber(params.get('p'));
    return {
        text,
        size: readSize(params.get('s')),
        angle: readNumber(params.get('a')) ?? 0,
        // GDAL anchors: 1 to 9 on the 3 x 3 grid, 10 to 12 on the baseline; 1 (top left) when it names none
        anchor: anchor !== null && Number.isInteger(anchor) && anchor >= 1 && anchor <= 12 ? anchor : 1,
        dx: readSize(params.get('dx')),
        dy: readSize(params.get('dy')),
        color: readPaint(params.get('c'))
    };
}

/** @param {string} text @returns {CadStyle | null} */
function readStyle(text) {
    const tools = readTools(text);
    if (!tools) return null;
    /** @type {CadStyle} */
    const style = { pen: null, brush: null, label: null };
    // The first tool of each kind counts
    for (const { name, params } of tools) {
        if (name === 'PEN' && !style.pen) style.pen = readPen(params);
        else if (name === 'BRUSH' && !style.brush) style.brush = readBrush(params);
        else if (name === 'LABEL' && !style.label) style.label = readLabel(params);
    }
    return style.pen || style.brush || style.label ? style : null;
}

// A drawing repeats a few hundred strings thousands of times (every wall of a layer has the same pen), so the
// result of a string is kept: the map asks for it for each feature of each tile at each draw. The texts differ, so
// the cache is bounded and starts again when it is full.
const CACHE_LIMIT = 30000;
/** @type {Map<string, CadStyle | null>} */
const parsed = new Map();

/**
 * The style a style string describes, or null when it describes none (empty, longer than MAX_STYLE_LENGTH,
 * malformed, or with no PEN, BRUSH or LABEL). Never throws. The result is shared: do not change it.
 * @param {unknown} text  the value of the OGR_STYLE field
 * @returns {Readonly<CadStyle> | null}
 */
export function parseOgrStyle(text) {
    if (typeof text !== 'string' || text === '' || text.length > MAX_STYLE_LENGTH) return null;
    if (parsed.has(text)) return parsed.get(text) ?? null;
    let style;
    try {
        style = readStyle(text);
    } catch {
        style = null;
    }
    if (parsed.size >= CACHE_LIMIT) parsed.clear();
    parsed.set(text, style);
    return style;
}

/**
 * Pure white and pure black: the colours AutoCAD's "colour 7" draws as (a drawing is made on a black screen or a
 * white sheet, and GDAL writes it as #000000), which cannot be seen on every background.
 * @param {Paint | null | undefined} paint
 */
export function isWhiteOrBlack(paint) {
    return !!paint && (paint.hex === '#ffffff' || paint.hex === '#000000');
}

/**
 * The metres on the ground one CSS pixel covers of a Web Mercator map: its resolution (metres of the projection per
 * pixel) shrunk by the cosine of the latitude, since the projection stretches the east-west distances by its inverse.
 * @param {number} resolution  metres of the projection per CSS pixel
 * @param {number} y  northing of the place, Web Mercator metres
 */
export function groundMetresPerPixel(resolution, y) {
    // cos(latitude) = 1 / cosh(y / R) on the sphere of Web Mercator
    return resolution / Math.cosh(y / EARTH_RADIUS);
}

/**
 * A size in CSS pixels. The sizes in `g` follow the zoom, the others (px, pt, mm, cm, in) are the same size on every
 * zoom.
 * @param {Size} size
 * @param {{ metresPerUnit?: number | null, groundMetresPerPixel?: number | null }} scale  metres of a unit of the
 *   drawing, and metres on the ground of a CSS pixel here
 * @returns {number | null}  null for a size in `g` when either is not known
 */
export function sizeToPixels(size, { metresPerUnit, groundMetresPerPixel: ground } = {}) {
    if (size.unit !== 'g') return size.value * CSS_PX_PER_UNIT[size.unit];
    return metresPerUnit && metresPerUnit > 0 && ground && ground > 0 ? (size.value * metresPerUnit) / ground : null;
}

/**
 * The height of a text on the screen, in CSS pixels: its size over the ground metres of a pixel, or DEFAULT_TEXT_PX
 * when it has no size or the drawing has no known unit. A size of zero or less gives 0, which is below MIN_TEXT_PX: the
 * text is not drawn.
 * @param {Label} label
 * @param {{ metresPerUnit?: number | null, groundMetresPerPixel?: number | null }} scale
 */
export function labelHeightPixels(label, scale) {
    const pixels = label.size ? sizeToPixels(label.size, scale) : null;
    // A size of zero (or below) is a text that is not to be seen, not one without a size
    return pixels === null ? DEFAULT_TEXT_PX : Math.max(0, pixels);
}

// The text is placed from the anchor of GDAL (1 to 9 on a 3 x 3 grid from the top left, 10 to 12 on the baseline);
// align and baseline are the words of a canvas context
const ANCHOR_ALIGN = Object.freeze(['left', 'center', 'right']);
const ANCHOR_BASELINE = Object.freeze(['top', 'middle', 'bottom', 'alphabetic']);

/**
 * The canvas alignment that puts the anchor of GDAL (1 to 12) at the point of the text.
 * @param {number} anchor
 * @returns {{ textAlign: 'left' | 'center' | 'right', textBaseline: 'top' | 'middle' | 'bottom' | 'alphabetic' }}
 */
export function anchorAlignment(anchor) {
    const index = Math.min(Math.max(Math.round(anchor), 1), 12) - 1;
    return {
        textAlign: /** @type {'left' | 'center' | 'right'} */ (ANCHOR_ALIGN[index % 3]),
        textBaseline: /** @type {'top' | 'middle' | 'bottom' | 'alphabetic'} */ (ANCHOR_BASELINE[Math.floor(index / 3)])
    };
}

/**
 * The width of a pen in CSS pixels when it is the same on every zoom: a pen in px, pt, mm, cm or in, or the fallback
 * of a pen with no width. A pen in the units of the drawing is the map's to scale (sizeToPixels).
 * @param {Pen} pen
 * @param {number} fallback
 */
export function fixedPenWidth(pen, fallback) {
    if (!pen.width || pen.width.unit === 'g') return fallback;
    return Math.max(1, sizeToPixels(pen.width) ?? fallback);
}

/**
 * The Giro3D style of a CAD feature: the pen colour for lines and points, the brush colour for polygons (half
 * opaque, with the brush colour as the outline of a polygon with no pen), pure white and pure black in the colour
 * that reads on the scene. A feature with no style gets `base`, the style the scene had before. The labels are not drawn
 * in 3D: a feature with a label shows as a point of its colour.
 * @param {Readonly<CadStyle> | null} style
 * @param {{ foreground: string, base: any }} scene  the colour of what is drawn on the background of the scene, and
 *   the style of a feature with no style, which also gives the width of a line and the size of a point
 * @returns {any}
 */
export function sceneStyleOf(style, { foreground, base }) {
    if (!style) return base;
    const { lineWidth } = base.stroke;
    const { pointSize } = base.point;
    /** @param {Paint} paint */
    const hex = paint => (isWhiteOrBlack(paint) ? foreground : paint.hex);
    const outline = style.pen?.color ?? style.brush?.color ?? style.label?.color;
    const color = outline ? hex(outline) : base.stroke.color;
    const stroke = { color, lineWidth: style.pen ? fixedPenWidth(style.pen, lineWidth) : lineWidth };
    const result = { stroke, point: { color, pointSize } };
    return style.brush ? { ...result, fill: { color: hex(style.brush.color), opacity: FILL_OPACITY * style.brush.color.alpha } } : result;
}
