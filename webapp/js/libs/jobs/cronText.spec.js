/** A cron expression in words; what has no sentence stays as written. */
import { describe, it, expect } from 'vitest';
import { cronText } from './cronText';

describe('cronText', () => {
    it.each([
        ['* * * * *', 'every minute'],
        ['*/5 * * * *', 'every 5 minutes'],
        ['0 * * * *', 'every hour, at minute 0'],
        ['0 */6 * * *', 'every 6 hours'],
        ['30 */6 * * *', 'every 6 hours, at minute 30'],
        ['30 4 * * *', 'every day at 04:30 UTC'],
        ['0 2 * * 0', 'every Sunday at 02:00 UTC'],
        ['0 2 * * 7', 'every Sunday at 02:00 UTC'],
        ['15 1 1 * *', 'on day 1 of every month at 01:15 UTC'],
        ['disabled', 'disabled'],
        // Not "every 7 hours": the count starts again each day
        ['0 */7 * * *', '0 */7 * * *'],
        ['*/7 * * * *', '*/7 * * * *'],
        ['0 3 * 1 *', '0 3 * 1 *'],
        ['0 3 1 * 1', '0 3 1 * 1'],
        ['0 9-17 * * *', '0 9-17 * * *'],
        ['0 0 3 * * *', '0 0 3 * * *'],
        [null, '']
    ])('says %s as "%s"', (cron, text) => {
        expect(cronText(cron)).toBe(text);
    });
});
