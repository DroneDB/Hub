import { describe, it, expect } from 'vitest';
import { maySeePeople, peoplePageState } from './access';

const account = over => ({ service: true, team: true, branding: true, guest: false, ownsOrganizations: true, ...over });

describe('the People page', () => {
    it.each([
        // invitations, account, what the page shows, whether the menu has it
        [true, account(), 'ready', true],
        [true, account({ team: false }), 'noTeam', true],
        [true, account({ ownsOrganizations: false }), 'noOrganizations', false],
        [true, account({ service: false, guest: true }), 'absent', false],
        [false, account(), 'absent', false],
        [true, null, 'absent', false]
    ])('invitations %s, %o: %s', (invitations, who, state, menu) => {
        expect(peoplePageState(invitations, who)).toBe(state);
        expect(maySeePeople(invitations, who)).toBe(menu);
    });
});
