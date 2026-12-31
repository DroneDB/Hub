import { describe, it, expect } from 'vitest';
import { buildPeople, highestLevel, levelOfAddress } from './people';

const invitation = (email, permissions, state = 'open') => ({ id: `${email}-${permissions}-${state}`, email, permissions, state });
const data = {
    people: [
        { userName: 'zed', email: 'Zed@example.com', isOwner: false, organizations: [{ slug: 'a', permissions: 0 }] },
        { userName: 'owner', email: 'me@example.com', isOwner: true, organizations: [] }
    ],
    invitations: [invitation('zed@example.com', 1), invitation('new@example.com', 0), invitation('NEW@example.com', 2, 'ended')]
};

describe('buildPeople', () => {
    it('shows each person once, the owner first, with the invitations of their address whatever its case', () => {
        const people = buildPeople(data);
        expect(people.map(p => p.userName ?? p.email)).toEqual(['owner', 'new@example.com', 'zed']);
        expect(people[1].invitations).toHaveLength(2);
        expect(people[2].invitations).toHaveLength(1);
        expect(buildPeople(null)).toEqual([]);
    });

    it('takes the highest level of the memberships and the open invitations', () => {
        const people = buildPeople(data);
        expect(levelOfAddress(people, 'ZED@example.com')).toBe(1);
        expect(levelOfAddress(people, 'new@example.com')).toBe(0);
        expect(levelOfAddress(people, 'me@example.com')).toBe(3);
        expect(levelOfAddress(people, 'nobody@example.com')).toBeNull();
        expect(highestLevel({ invitations: [invitation('x@y.z', 3, 'ended')] })).toBeNull();
        // An editor in an organization that is not in the list at hand
        expect(highestLevel({ isEditor: true, organizations: [{ permissions: 0 }] })).toBe(1);
        expect(highestLevel({ isEditor: true, organizations: [{ permissions: 2 }] })).toBe(2);
    });
});
