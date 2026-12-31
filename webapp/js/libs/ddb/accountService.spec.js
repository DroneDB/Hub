/**
 * What the account may do, read from GET /users/me: null without a session or with a Registry that does not say, and an
 * answer that arrives after the session changed is dropped.
 */
import { describe, it, expect, vi } from 'vitest';
import AccountService from './accountService';

const registry = (answer, loggedIn = true) => ({ isLoggedIn: () => loggedIn, currentUser: vi.fn(answer) });

describe('AccountService', () => {
    it('keeps the account of the answer, and null for a Registry that does not say', async () => {
        const service = new AccountService(registry(async () => ({ userName: 'ann', account: { team: true } })));
        await expect(service.load()).resolves.toEqual({ team: true });
        const older = new AccountService(registry(async () => ({ userName: 'ann' })));
        await expect(older.load()).resolves.toBeNull();
    });

    it('asks nothing without a session', async () => {
        const reg = registry(async () => ({ account: {} }), false);
        await expect(new AccountService(reg).load()).resolves.toBeNull();
        expect(reg.currentUser).not.toHaveBeenCalled();
    });

    it('drops the answer of the session before', async () => {
        let answer;
        const service = new AccountService(registry(() => new Promise(resolve => { answer = resolve; })));
        const reading = service.load();
        service.clear();
        answer({ account: { team: true } });
        await expect(reading).resolves.toBeNull();
    });
});
