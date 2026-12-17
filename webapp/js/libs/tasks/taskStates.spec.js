/**
 * The task states the Hub reads: a task waiting for another of its user to end is in progress, a state the Hub does not
 * know yet is never taken for an end.
 */
import { describe, it, expect } from 'vitest';
import { ACTIVE_STATES, TERMINAL_STATES, isActiveState, isTerminalState, isWaitingBackgroundTask } from './taskStates';

describe('taskStates', () => {
    it('counts Waiting among the states in progress, not among the ends', () => {
        expect(ACTIVE_STATES).toContain('Waiting');
        expect(isActiveState('Waiting')).toBe(true);
        expect(isTerminalState('Waiting')).toBe(false);
        expect(TERMINAL_STATES).not.toContain('Waiting');
    });

    it('treats a state it does not know as not ended', () => {
        expect(isTerminalState('AStateOfTheFuture')).toBe(false);
        for (const state of TERMINAL_STATES) expect(isActiveState(state)).toBe(false);
    });

    it('takes a background task that waits for its user as a task that has not started', () => {
        expect(isWaitingBackgroundTask({ background: true, state: 'Waiting' })).toBe(true);
        expect(isWaitingBackgroundTask({ background: true, state: 'Processing' })).toBe(false);
    });
});
