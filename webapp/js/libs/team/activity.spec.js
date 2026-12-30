import { describe, it, expect } from 'vitest';
import { activityText } from './activity';

describe('activityText', () => {
    it('names the levels that the record gives as numbers', () => {
        const text = activityText({ action: 'member.changed', target: 'bob', oldValue: '0', newValue: '1' });
        expect(text).toContain('bob');
        expect(text).toContain('Read Only');
        expect(text).toContain('Read/Write');
    });

    it('shows an action it does not know by its name', () => {
        expect(activityText({ action: 'something.new', target: 'bob' })).toBe('something.new bob');
    });
});
