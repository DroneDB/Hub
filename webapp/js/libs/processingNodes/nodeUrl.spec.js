/**
 * The check of a node address before it is sent: the rules of the Registry for the URL of an organization node (http or
 * https with a host, no user name, password, query or fragment, 400 characters at most), in the Registry's sentences.
 */
import { describe, it, expect } from 'vitest';
import { nodeUrlProblem, isInsecureUrl } from './nodeUrl';
import { NODE_BAD_URL, NODE_URL_MAX_LENGTH } from './nodeSentences';

describe('nodeUrlProblem', () => {
    it.each([
        ['https://node.example.com'],
        ['https://node.example.com/'],
        ['https://node.example.com/path/to/node'],
        ['https://node.example.com:8443/path/'],
        ['HTTPS://NODE.EXAMPLE.COM:443/'],
        ['http://10.0.0.7:3000'],
        ['http://localhost:3001'],
        ['  https://spark1.webodm.net  ']
    ])('takes %s', address => {
        expect(nodeUrlProblem(address)).toBeNull();
    });

    it.each([
        ['an empty address', ''],
        ['blanks', '   '],
        ['no scheme', 'node.example.com'],
        ['a host and a port without a scheme', 'node.example.com:3000'],
        ['another scheme', 'ftp://node.example.com'],
        ['a script', 'javascript:alert(1)'],
        ['a scheme without a host', 'https://'],
        ['a scheme with an empty host and a path', 'https:///path'],
        ['a user name', 'https://user@node.example.com'],
        ['a user name and a password', 'https://user:secret@node.example.com'],
        ['an empty user name', 'https://@node.example.com'],
        ['a query', 'https://node.example.com/?token=abc'],
        ['an empty query', 'https://node.example.com?'],
        ['a fragment', 'https://node.example.com/#top'],
        ['an empty fragment', 'https://node.example.com#'],
        ['a bad port', 'https://node.example.com:99999'],
        ['a space in the host', 'https://node example.com']
    ])('refuses %s with the sentence of the Registry', (_name, address) => {
        expect(nodeUrlProblem(address)).toBe(NODE_BAD_URL);
    });

    it('refuses an address of more than 400 characters, and takes one of exactly 400', () => {
        const base = 'https://node.example.com/';
        expect(nodeUrlProblem(base + 'a'.repeat(NODE_URL_MAX_LENGTH - base.length))).toBeNull();
        expect(nodeUrlProblem(base + 'a'.repeat(NODE_URL_MAX_LENGTH - base.length + 1))).toBe(NODE_BAD_URL);
    });

    it('takes http and https alike: whether this server takes http is the Registry\'s to say, at the save', () => {
        expect(nodeUrlProblem('http://10.0.0.7:3000')).toBeNull();
        expect(nodeUrlProblem('https://node.example.com')).toBeNull();
    });

    it('has the sentence of the Registry word for word, without a long dash', () => {
        expect(NODE_BAD_URL).toBe('Enter a URL with a host and no user name, password, query, or fragment.');
        expect(NODE_BAD_URL).not.toMatch(/[\u2013\u2014]/);
    });
});

describe('isInsecureUrl', () => {
    it('is true for http, in any case and with blanks around it, and for nothing else', () => {
        expect(isInsecureUrl('http://10.0.0.7:3000')).toBe(true);
        expect(isInsecureUrl('  HTTP://host')).toBe(true);
        expect(isInsecureUrl('https://host')).toBe(false);
        expect(isInsecureUrl('')).toBe(false);
        expect(isInsecureUrl(null)).toBe(false);
    });
});
