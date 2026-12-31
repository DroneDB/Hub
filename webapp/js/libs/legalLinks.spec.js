import { describe, it, expect } from 'vitest';
import { legalLinks, plansUrl } from './legalLinks';

describe('legalLinks', () => {
    it('gives a link for each configured address, and none for a null one', () => {
        expect(legalLinks({ privacyUrl: 'https://a.test/privacy', termsUrl: null, abuseUrl: '' }).map(l => l.href))
            .toEqual(['https://a.test/privacy']);
        expect(legalLinks({})).toEqual([]);
        expect(plansUrl({ plansUrl: null })).toBeNull();
    });
});
