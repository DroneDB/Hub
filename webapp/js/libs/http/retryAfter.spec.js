import { describe, it, expect } from 'vitest';
import { parseRetryAfterSeconds, waitText } from './retryAfter';

describe('parseRetryAfterSeconds', () => {
    it('reads a number of seconds, and nothing else', () => {
        expect(parseRetryAfterSeconds('300')).toBe(300);
        expect(parseRetryAfterSeconds('0')).toBe(0);
        expect(parseRetryAfterSeconds(null)).toBeNull();
        expect(parseRetryAfterSeconds('')).toBeNull();
        expect(parseRetryAfterSeconds('-1')).toBeNull();
        expect(parseRetryAfterSeconds('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
    });
});

describe('waitText', () => {
    it('says seconds under a minute and whole minutes from a minute on, rounded up, as the Registry does', () => {
        expect(waitText(1)).toBe('1 second');
        expect(waitText(0)).toBe('1 second');
        expect(waitText(45)).toBe('45 seconds');
        expect(waitText(59)).toBe('59 seconds');
        expect(waitText(60)).toBe('1 minute');
        expect(waitText(61)).toBe('2 minutes');
        expect(waitText(299)).toBe('5 minutes');
        expect(waitText(300)).toBe('5 minutes');
    });
});
