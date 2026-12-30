import { describe, it, expect } from 'vitest';
import { brandingPageState, maySeeBranding } from './access';

const account = (over = {}) => ({ service: true, team: true, branding: true, guest: false, ownsOrganizations: true, ...over });

describe('who has the Branding page, and what it shows', () => {
    it.each([
        ['an owner whose plan has branding', true, account(), 'ready'],
        ['an owner whose plan has none', true, account({ branding: false }), 'noBranding'],
        ['a member who owns no organization', true, account({ ownsOrganizations: false }), 'absent'],
        ['an account without service', true, account({ service: false }), 'absent'],
        ['a server without brands', false, account(), 'absent'],
        ['nobody', true, null, 'absent']
    ])('%s', (_label, brands, who, state) => {
        expect(brandingPageState(brands, who)).toBe(state);
        expect(maySeeBranding(brands, who)).toBe(state !== 'absent');
    });
});
