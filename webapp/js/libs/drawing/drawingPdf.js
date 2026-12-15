// @ts-check
/**
 * What the PDF of the drawing viewer holds: one landscape A4 page with the file name, the date and the view as an image,
 * fitted to the page. It is a module of its own so that the viewer loads it, with the PDF library, on the first export.
 */
import { middleEllipsis } from '@/libs/format';
import { localDateStamp } from '@/libs/reports/pdf/pdfFileName';
import { INK, MUTED } from '@/libs/reports/pdf/pdfTheme';
import { withPdfText } from '@/libs/reports/pdf/pdfText';
import { robotoHasGlyph } from '@/libs/reports/pdf/robotoGlyphs';

/** A4 landscape, in points */
const PAGE = Object.freeze({ width: 841.89, height: 595.28, margin: 28 });
/** The line above the image (the name and the date) and the space under it, in points */
const HEADER_HEIGHT = 24;
/** Left for the layout of the library, so that the image never makes a second page */
const SLACK = 6;

/** The most characters of the name above the image: a longer name is cut in the middle, so the line is one and the image stays on the page */
const TITLE_MAX_CHARS = 70;

/** The room the image has on the page, in points. */
export const IMAGE_FIT = Object.freeze(/** @type {[number, number]} */ ([
    PAGE.width - 2 * PAGE.margin - SLACK,
    PAGE.height - 2 * PAGE.margin - HEADER_HEIGHT - SLACK
]));

/**
 * The text of a file name as the font of the PDF can draw it: a character it has no glyph for is a "?", not an empty box.
 * @param {string} text
 */
function printable(text) {
    return Array.from(text, character => {
        const codePoint = /** @type {number} */ (character.codePointAt(0));
        return codePoint < 0x20 || robotoHasGlyph(codePoint) ? character : '?';
    }).join('');
}

/**
 * The definition of the PDF.
 * @param {object} options
 * @param {string} options.image  the view as a data URL
 * @param {string} options.name  the file name of the drawing, shown above the view
 * @param {Date} options.date  the day of the export
 * @returns {any}
 */
export function drawingPdfDefinition({ image, name, date }) {
    const title = printable(name);
    return {
        pageSize: 'A4',
        pageOrientation: 'landscape',
        pageMargins: [PAGE.margin, PAGE.margin, PAGE.margin, PAGE.margin],
        info: { title, creator: 'DroneDB Hub', creationDate: date },
        defaultStyle: { font: 'Roboto', fontSize: 10, color: INK },
        // The text pass copies the nodes it knows: the date of `info` is not one of them
        content: withPdfText([
            {
                columns: [
                    { text: middleEllipsis(title, TITLE_MAX_CHARS), noWrap: true, bold: true, fontSize: 12, width: '*' },
                    { text: localDateStamp(date), color: MUTED, alignment: 'right', width: 'auto' }
                ],
                margin: [0, 0, 0, HEADER_HEIGHT - 14]
            },
            { image, fit: IMAGE_FIT, alignment: 'center' }
        ])
    };
}
