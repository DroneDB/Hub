import { describe, it, expect } from 'vitest';
import { addressesProblem, resultsByAddress, sendAgainBlock, splitAddresses } from './invitations';

describe('the addresses of the invite form', () => {
    it('are separated by commas, semicolons or spaces, each once', () => {
        expect(splitAddresses(' a@x.com, b@x.com;A@x.com\n c@x.com ')).toEqual(['A@x.com', 'b@x.com', 'c@x.com']);
    });

    it.each([
        ['', 'at least one'],
        ['a@x.com nobody', 'nobody'],
        [Array.from({ length: 21 }, (_, i) => `u${i}@x.com`).join(' '), '20 addresses']
    ])('refuses "%s"', (text, problem) => {
        expect(addressesProblem(text)).toContain(problem);
    });

    it('accepts addresses', () => {
        expect(addressesProblem('a@x.com b@x.com')).toBeNull();
    });
});

describe('sendAgainBlock', () => {
    const NOW = Date.parse('2026-01-01T10:00:00Z');
    const LATER = '2026-01-01T10:03:00Z';
    it.each([
        // sentAt, canSendAgainAt, the reason it is blocked
        ['2026-01-01T09:00:00Z', '2026-01-01T09:05:00Z', ''],
        ['2026-01-01T09:58:00Z', LATER, '3 minutes'],
        ['2026-01-01T09:00:00Z', null, 'cannot be sent again'],
        // An e-mail that was not sent can be sent at once
        [null, LATER, '']
    ])('sent %s, again from %s', (sentAt, canSendAgainAt, reason) => {
        const blocked = sendAgainBlock({ sentAt, canSendAgainAt }, NOW);
        if (reason) expect(blocked).toContain(reason);
        else expect(blocked).toBe('');
    });
});

describe('resultsByAddress', () => {
    it('gives one e-mail and one link for all the organizations of an address', () => {
        const [first, second] = resultsByAddress([
            { email: 'a@x.com', organization: 'one', result: 'alreadyMember', sent: false },
            { email: 'a@x.com', organization: 'two', result: 'invited', sent: true, acceptUrl: 'https://h/invite/t' },
            { email: 'b@x.com', organization: 'one', result: 'alreadyMember', sent: false }
        ]);
        expect(first).toMatchObject({ invited: true, sent: true, acceptUrl: 'https://h/invite/t' });
        expect(first.lines).toHaveLength(2);
        expect(second).toMatchObject({ invited: false, acceptUrl: null });
    });
});
