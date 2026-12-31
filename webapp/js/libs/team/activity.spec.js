import { describe, it, expect } from 'vitest';
import { activityParts } from './activity';

describe('activityParts', () => {
    it('gives what happened, to whom, and the levels by name', () => {
        const parts = activityParts({ action: 'member.changed', target: 'bob', oldValue: '0', newValue: '1' });
        expect(parts.subject).toBe('bob');
        expect(parts.details).toBe('Read Only to Read/Write');
    });

    it('shows an action it does not know by its name', () => {
        expect(activityParts({ action: 'something.new', target: 'bob' })).toEqual({ text: 'something.new', subject: 'bob', details: '' });
    });
});
