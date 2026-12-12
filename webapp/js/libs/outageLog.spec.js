/**
 * The console of a request that is tried again by itself while the server cannot be reached: one warning without the
 * stack when the outage starts, nothing for the failures that follow, one line when the server answers again. An answer
 * of the server that is an error is no outage: the caller logs it.
 */
import { describe, it, expect, vi } from 'vitest';
import { createOutageLog } from './outageLog';
import { ApiError } from '@/libs/ddb/apiError';

const unreachable = () => new ApiError('Network error: Failed to fetch', 0, { originalError: new TypeError('Failed to fetch') });
const timedOut = () => new ApiError('Request timed out after 30s', 0);

function logged() {
    const logger = { warn: vi.fn(), info: vi.fn() };
    return { logger, outage: createOutageLog('poller', { logger }) };
}

describe('createOutageLog', () => {
    it('warns once when the server cannot be reached, with the message and no error object, however many polls fail', () => {
        const { logger, outage } = logged();
        for (let i = 0; i < 20; i++) expect(outage.failed(i % 2 ? timedOut() : unreachable())).toBe(true);

        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls[0]).toEqual(['poller: the server cannot be reached (Network error: Failed to fetch); trying again until it answers']);
        expect(logger.info).not.toHaveBeenCalled();
        expect(outage.down).toBe(true);
    });

    it('says once that the server answers again, and warns again for the next outage', () => {
        const { logger, outage } = logged();
        outage.failed(unreachable());
        outage.answered();
        outage.answered();
        expect(logger.info).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith('poller: the server answers again');
        expect(outage.down).toBe(false);

        outage.failed(unreachable());
        outage.failed(unreachable());
        expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('says nothing when the server answers and there was no outage', () => {
        const { logger, outage } = logged();
        outage.answered();
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('leaves an answer of the server that is an error to the caller: a 5xx, a body that does not parse, any other error', () => {
        const { logger, outage } = logged();
        expect(outage.failed(new ApiError('Internal Server Error', 500))).toBe(false);
        expect(outage.failed(new ApiError('Failed to parse response: Unexpected token', 200))).toBe(false);
        expect(outage.failed(new SyntaxError('Unexpected token'))).toBe(false);
        expect(outage.failed(null)).toBe(false);
        expect(logger.warn).not.toHaveBeenCalled();
        expect(outage.down).toBe(false);
    });
});
