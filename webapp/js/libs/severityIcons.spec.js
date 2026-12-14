import { describe, it, expect } from 'vitest';
import { severityIcon } from './severityIcons';
import { STOP_ICON } from './glyphs';

const SEVERITIES = ['info', 'success', 'warn', 'error'];

describe('severityIcon', () => {
    it('has a different icon for each severity', () => {
        expect(new Set(SEVERITIES.map(severityIcon)).size).toBe(SEVERITIES.length);
    });

    it('has the icon of info for a severity without one of its own', () => {
        for (const severity of ['secondary', 'contrast', 'unheard-of', undefined]) expect(severityIcon(severity)).toBe(severityIcon('info'));
    });

    it('does not take the glyph that means Stop for an error', () => {
        expect(severityIcon('error')).not.toBe(STOP_ICON);
    });
});
