// @ts-check
/**
 * What the bytes of a DXF file say about how to read it. dxf-viewer decodes the file as UTF-8 and ignores the
 * `$DWGCODEPAGE` of the header, but a DXF written before AutoCAD 2007 is in a Windows code page (an Italian drawing is
 * `ANSI_1252`, "Citt\xe0" is one byte for the accent): read as UTF-8 its accents become the replacement character. So the
 * viewer looks at the bytes first, and a file that is not UTF-8 is decoded with the code page of its header.
 */

/** How much of the start of the file holds the header section (the code page, with the other variables). */
const HEADER_BYTES = 256 * 1024;

/** The text a binary DXF starts with. */
const BINARY_SENTINEL = 'AutoCAD Binary DXF';

/** `$DWGCODEPAGE`, then its value (group 3): the line after the variable name is the group code, the next its value. */
const CODEPAGE_VARIABLE = /\$DWGCODEPAGE[ \t]*\r?\n[ \t]*3[ \t]*\r?\n[ \t]*([^\r\n]*?)[ \t]*(?:\r?\n|$)/i;

/** The code pages that are not windows-<number> in the Encoding Standard, by number. */
const OTHER_CODEPAGES = Object.freeze(/** @type {Record<string, string>} */ ({
    932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5'
}));

/**
 * The text encoding label of a `$DWGCODEPAGE` value (`ANSI_1252` is windows-1252), or null for a code page this does
 * not know (the DOS and Mac ones).
 * @param {string | null | undefined} codepage
 * @returns {string | null}
 */
export function encodingOfCodepage(codepage) {
    const match = /^ANSI_(\d+)$/i.exec((codepage || '').trim());
    if (!match) return null;
    const number = match[1];
    if (Object.hasOwn(OTHER_CODEPAGES, number)) return OTHER_CODEPAGES[number];
    return number === '874' || /^125[0-8]$/.test(number) ? `windows-${number}` : null;
}

/**
 * The `$DWGCODEPAGE` value in the text of the start of a DXF file, or null.
 * @param {string} headText
 * @returns {string | null}
 */
export function codepageOf(headText) {
    const match = CODEPAGE_VARIABLE.exec(headText);
    return match && match[1] ? match[1] : null;
}

/** @param {string} label @returns {boolean} whether this browser decodes the label */
function isDecodable(label) {
    try {
        new TextDecoder(label);
        return true;
    } catch {
        return false;
    }
}

/**
 * Reads the chunks of a DXF file as they arrive and says, at the end, whether the file is binary DXF and which
 * encoding its text has: UTF-8 when the bytes are valid UTF-8 (a pure ASCII file is), else the code page of its header,
 * else UTF-8 anyway (the file then has what dxf-viewer makes of it). Nothing is kept but the start of the file.
 * @returns {{ push: (chunk: Uint8Array) => void, finish: () => { binary: boolean, encoding: string } }}
 */
export function createDxfSniffer() {
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    let validUtf8 = true;
    /** @type {Uint8Array[]} */
    const headChunks = [];
    let headBytes = 0;

    return {
        push(chunk) {
            if (validUtf8) {
                try {
                    utf8.decode(chunk, { stream: true });
                } catch {
                    validUtf8 = false;
                }
            }
            if (headBytes < HEADER_BYTES) {
                const part = chunk.subarray(0, HEADER_BYTES - headBytes);
                headChunks.push(part);
                headBytes += part.length;
            }
        },
        finish() {
            if (validUtf8) {
                try {
                    // A file that ends in the middle of a character
                    utf8.decode();
                } catch {
                    validUtf8 = false;
                }
            }
            const head = new Uint8Array(headBytes);
            let at = 0;
            for (const part of headChunks) {
                head.set(part, at);
                at += part.length;
            }
            // Latin-1: the header variables are ASCII, and every byte is a character
            const headText = new TextDecoder('windows-1252').decode(head);
            const binary = headText.startsWith(BINARY_SENTINEL);
            if (validUtf8) return { binary, encoding: 'utf-8' };
            const label = encodingOfCodepage(codepageOf(headText));
            return { binary, encoding: label && isDecodable(label) ? label : 'utf-8' };
        }
    };
}
