/**
 * How a DXF file is decoded: UTF-8 when its bytes are, else the code page of its header.
 */
import { describe, it, expect } from 'vitest';
import { codepageOf, createDxfSniffer, encodingOfCodepage } from './dxfEncoding';

const header = (codepage, eol = '\n') => ['  0', 'SECTION', '  2', 'HEADER', '  9', '$ACADVER', '  1', 'AC1009', '  9', '$DWGCODEPAGE', '  3', codepage, '  0', 'ENDSEC', ''].join(eol);
/** One byte for each character, as a file in a Windows code page has them */
const bytesOf = text => Uint8Array.from(text, c => c.charCodeAt(0));
const utf8 = text => new TextEncoder().encode(text);

describe('encodingOfCodepage', () => {
    it.each([
        ['ANSI_1252', 'windows-1252'],
        ['ansi_1251', 'windows-1251'],
        [' ANSI_1250 ', 'windows-1250'],
        ['ANSI_874', 'windows-874'],
        ['ANSI_932', 'shift_jis'],
        ['ANSI_936', 'gbk'],
        ['ANSI_949', 'euc-kr'],
        ['ANSI_950', 'big5'],
        ['ANSI_1259', null],
        ['DOS850', null],
        ['', null],
        [null, null]
    ])('%s is %s', (codepage, encoding) => {
        expect(encodingOfCodepage(codepage)).toBe(encoding);
    });
});

describe('codepageOf', () => {
    it.each([
        ['an LF file', header('ANSI_1252'), 'ANSI_1252'],
        ['a CRLF file', header('ANSI_1252', '\r\n'), 'ANSI_1252'],
        ['a header without it', '  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\nAC1009\n', null],
        ['an empty value', header(''), null]
    ])('%s', (_, text, codepage) => {
        expect(codepageOf(text)).toBe(codepage);
    });
});

describe('createDxfSniffer', () => {
    /** @param {Uint8Array[]} chunks */
    const sniff = (...chunks) => {
        const sniffer = createDxfSniffer();
        chunks.forEach(chunk => sniffer.push(chunk));
        return sniffer.finish();
    };

    it.each([
        ['an ASCII file', bytesOf(header('ANSI_1252')), 'utf-8'],
        ['a UTF-8 file that names a Windows code page (a drawing of 2007 or later does)', utf8(`${header('ANSI_1252')}Città`), 'utf-8'],
        ['a Latin-1 file with its code page', bytesOf(`${header('ANSI_1252')}Città`), 'windows-1252'],
        ['a Cyrillic file with its code page', bytesOf(`${header('ANSI_1251')}Ï`), 'windows-1251'],
        ['a Japanese file with its code page', bytesOf(`${header('ANSI_932')}\u0083`), 'shift_jis'],
        ['a file that is not UTF-8 and names no code page', bytesOf('  0\nSECTION\n  2\nENTITIES\nCittà'), 'utf-8'],
        ['a file that is not UTF-8 in a code page that is not known', bytesOf(`${header('DOS850')}Città`), 'utf-8']
    ])('%s: %s', (_, bytes, encoding) => {
        expect(sniff(bytes)).toEqual({ binary: false, encoding });
    });

    it('reads a character split between two chunks as the one character it is', () => {
        const bytes = utf8(`${header('ANSI_1252')}Città`);
        const cut = bytes.length - 1;
        expect(sniff(bytes.subarray(0, cut), bytes.subarray(cut)).encoding).toBe('utf-8');
    });

    it('takes a file that ends in the middle of a character for one that is not UTF-8', () => {
        const bytes = utf8(`${header('ANSI_1252')}Città`);
        expect(sniff(bytes.subarray(0, bytes.length - 1)).encoding).toBe('windows-1252');
    });

    it('finds the code page when the header comes in the second chunk', () => {
        const head = bytesOf(header('ANSI_1252'));
        expect(sniff(head.subarray(0, 10), head.subarray(10), bytesOf('à')).encoding).toBe('windows-1252');
    });

    it('knows a binary DXF by its sentinel', () => {
        const binary = Uint8Array.from([...utf8('AutoCAD Binary DXF\r\n'), 0x1a, 0x00, 0xff, 0xfe]);
        expect(sniff(binary).binary).toBe(true);
        expect(sniff(bytesOf(header('ANSI_1252'))).binary).toBe(false);
    });
});
