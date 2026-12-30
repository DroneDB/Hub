/**
 * The form of a share link: the password it makes, the end of the day it sends and the change it asks for.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    GENERATED_PASSWORD_LENGTH, createRequest, endOfLocalDay, linkProblems, linkValues, localDateOf, newLinkPassword, updateRequest
} from './linkForm';

const zone = process.env.TZ;
const inZone = name => { process.env.TZ = name; };
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

const link = {
    id: 'l1', token: 'tok', name: 'Acme', hasPassword: true, hideDownloads: true, state: 'active', createdAt: '2027-01-02T10:00:00Z', version: 3,
    // The end of 31 January in Rome
    expiresAt: '2027-01-31T22:59:59.999Z'
};

describe('newLinkPassword', () => {
    it('makes a password of 16 characters, a different one each time', () => {
        const passwords = new Set(Array.from({ length: 20 }, newLinkPassword));
        expect(passwords.size).toBe(20);
        for (const password of passwords) expect(password).toMatch(/^[A-Za-z0-9]{16}$/);
    });

    it('draws again the bytes that would favour the first characters', () => {
        // 228 is the last whole multiple of the 57 characters below 256
        const draws = [255, 228, 0];
        vi.spyOn(crypto, 'getRandomValues').mockImplementation(bytes => bytes.fill(draws.length > 1 ? draws.shift() : draws[0]));
        expect(newLinkPassword()).toBe('A'.repeat(GENERATED_PASSWORD_LENGTH));
        expect(draws).toEqual([0]);
    });
});

describe('the end date', () => {
    it.each([
        ['Europe/Rome', '2027-01-31', '2027-01-31T22:59:59.999Z'],
        ['America/New_York', '2027-01-31', '2027-02-01T04:59:59.999Z'],
        // The clocks go forward, and back, during the day
        ['Europe/Rome', '2027-03-28', '2027-03-28T21:59:59.999Z'],
        ['Europe/Rome', '2027-10-31', '2027-10-31T22:59:59.999Z'],
        // The clocks go forward at midnight: the day ends where the next one starts, at 01:00
        ['America/Santiago', '2027-09-04', '2027-09-05T03:59:59.999Z']
    ])('is the end of the day in %s: %s', (timeZone, day, instant) => {
        inZone(timeZone);
        expect(endOfLocalDay(day)).toBe(instant);
        expect(localDateOf(instant)).toBe(day);
    });

    it('is none for what is no date', () => {
        expect(endOfLocalDay('')).toBeNull();
        expect(endOfLocalDay('20270-01-01')).toBeNull();
    });

    it('stays the stored one when the date field is not changed, also in another time zone', () => {
        inZone('Asia/Tokyo');
        const values = { ...linkValues(link), name: 'Acme 2' };
        expect(values.endDate).toBe('2027-02-01');
        expect(updateRequest(values, link).expiresAt).toBe(link.expiresAt);
        expect(updateRequest({ ...values, endDate: '2027-02-02' }, link).expiresAt).toBe('2027-02-02T14:59:59.999Z');
        expect(updateRequest({ ...values, endDate: '' }, link).expiresAt).toBeNull();
    });
});

describe('what is wrong with the values', () => {
    const password = 'The password must have 8 to 128 characters';
    const past = 'The end date must be in the future';
    it.each([
        ['nothing', null, { password: 'x'.repeat(8), endDate: '2027-03-01' }, {}],
        ['every field that is refused', null, { password: 'x'.repeat(7), endDate: '2027-02-28' }, { password, expiresAt: past }],
        ['a password that is too long', null, { password: 'x'.repeat(129) }, { password }],
        ['a text that is no date', null, { endDate: '20270-01-01' }, { expiresAt: 'Enter a valid date' }],
        ['nothing for the end date the link had', link, {}, {}],
        ['another end date that has passed', link, { endDate: '2027-02-01' }, { expiresAt: past }]
    ])('names %s', (_, stored, change, expected) => {
        inZone('Europe/Rome');
        vi.useFakeTimers({ now: new Date('2027-03-01T12:00:00Z') });
        expect(linkProblems({ ...linkValues(stored), ...change }, stored)).toEqual(expected);
    });
});

describe('what the form sends', () => {
    it('starts a new link with the download buttons shown, no password and no end date', () => {
        expect(createRequest(linkValues(null))).toEqual({ name: null, expiresAt: null, hideDownloads: false });
    });

    it.each([
        ['keeps the password', {}, {}],
        ['sets a password', { password: 'secret-12' }, { password: 'secret-12' }],
        ['removes the password', { removePassword: true }, { removePassword: true }]
    ])('%s', (_, change, expected) => {
        inZone('Europe/Rome');
        expect(updateRequest({ ...linkValues(link), ...change }, link))
            .toEqual({ name: 'Acme', expiresAt: link.expiresAt, hideDownloads: true, version: 3, ...expected });
    });
});
