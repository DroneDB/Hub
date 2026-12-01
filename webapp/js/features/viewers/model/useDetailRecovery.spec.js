import { describe, it, expect, vi } from 'vitest';
import { ref, effectScope } from 'vue';
import { useDetailRecovery, RESTORING_TEXT, FAILED_TEXT, REDUCED_TEXT } from './useDetailRecovery';

function make(stored = 'high') {
    const preference = ref(stored);
    const apply = vi.fn();
    const reload = vi.fn();
    const scope = effectScope();
    const recovery = scope.run(() => useDetailRecovery({ preference, apply, reload }));
    return { preference, apply, reload, recovery, scope };
}
/** A loss and the context back: whether the model is to be opened again. */
const loseAndRestore = recovery => {
    recovery.lost();
    return recovery.restored();
};

describe('useDetailRecovery', () => {
    it('is the level the user chose, with no notice, until the context is lost', () => {
        const { recovery, apply } = make('balanced');
        expect(recovery.level.value).toBe('balanced');
        expect(recovery.reduced.value).toBeNull();
        expect(recovery.notice.value).toBeNull();
        expect(apply).not.toHaveBeenCalled();
    });

    it('says the model is being restored from the loss, and asks for no change before the context is back', () => {
        const { recovery, apply } = make();
        recovery.lost();
        expect(recovery.notice.value).toEqual({ severity: 'info', text: RESTORING_TEXT });
        expect(recovery.level.value).toBe('high');
        expect(apply).not.toHaveBeenCalled();
    });

    it('opens the model again one level lower when the context is back, and applies it before anything is made', () => {
        const { recovery, apply } = make('high');
        expect(loseAndRestore(recovery)).toBe(true);
        expect(recovery.level.value).toBe('balanced');
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledWith('balanced');
        // Still restoring until the model is open again
        expect(recovery.notice.value.text).toBe(RESTORING_TEXT);
        recovery.opened();
        expect(recovery.notice.value).toEqual({ severity: 'warn', text: REDUCED_TEXT, action: { label: 'Back to High', run: expect.any(Function) } });
    });

    it('goes down one level at each loss, and the lowest one lost is final: no more attempts', () => {
        const { recovery, apply, reload } = make('high');
        expect(loseAndRestore(recovery)).toBe(true);
        recovery.opened();
        expect(loseAndRestore(recovery)).toBe(true);
        recovery.opened();
        expect(recovery.level.value).toBe('saver');
        expect(apply.mock.calls.map(c => c[0])).toEqual(['balanced', 'saver']);

        recovery.lost();
        expect(recovery.state.value).toBe('failed');
        expect(recovery.restored()).toBe(false);
        expect(recovery.level.value).toBe('saver');
        expect(recovery.notice.value).toEqual({ severity: 'error', text: FAILED_TEXT, action: { label: 'Reload', run: reload } });
        // A restore after that, or another loss, does not start another attempt
        expect(recovery.restored()).toBe(false);
        recovery.lost();
        expect(recovery.restored()).toBe(false);
        expect(apply).toHaveBeenCalledTimes(2);
    });

    it('is final at once when the user chose the lowest detail', () => {
        const { recovery, apply } = make('saver');
        recovery.lost();
        expect(recovery.notice.value.severity).toBe('error');
        expect(recovery.restored()).toBe(false);
        expect(apply).not.toHaveBeenCalled();
    });

    it('reloads from the action of the failure', () => {
        const { recovery, reload } = make('saver');
        recovery.lost();
        recovery.notice.value.action.run();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('reduces once for a loss, whatever the number of restores', () => {
        const { recovery } = make('high');
        recovery.lost();
        expect(recovery.restored()).toBe(true);
        expect(recovery.restored()).toBe(false);
        expect(recovery.level.value).toBe('balanced');
    });

    it('goes down again from the reduced level when the context is lost while the model is opened again', () => {
        const { recovery } = make('high');
        expect(loseAndRestore(recovery)).toBe(true);
        // No opened(): the next loss comes first
        expect(loseAndRestore(recovery)).toBe(true);
        expect(recovery.level.value).toBe('saver');
    });

    it('ignores a restore that no loss came before', () => {
        const { recovery, apply } = make();
        expect(recovery.restored()).toBe(false);
        expect(apply).not.toHaveBeenCalled();
    });

    it('goes back to the level of the user from the action of the notice, which applies it and takes the notice away', () => {
        const { recovery, apply } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        recovery.notice.value.action.run();
        expect(recovery.reduced.value).toBeNull();
        expect(recovery.level.value).toBe('high');
        expect(apply).toHaveBeenLastCalledWith('high');
        expect(recovery.notice.value).toBeNull();
    });

    it('does not change the preference', () => {
        const { recovery, preference } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        expect(preference.value).toBe('high');
    });

    it('drops the reduction when the user chooses another detail, which is then the level in effect', () => {
        const { recovery, apply, preference } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        expect(recovery.level.value).toBe('balanced');
        apply.mockClear();

        preference.value = 'saver';
        expect(recovery.reduced.value).toBeNull();
        expect(recovery.level.value).toBe('saver');
        expect(recovery.notice.value).toBeNull();
        expect(apply.mock.calls).toEqual([['saver']]);
    });

    it('applies nothing again when the choice of the user is the level in effect already', () => {
        const { recovery, apply, preference } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        apply.mockClear();
        preference.value = 'balanced';
        expect(recovery.reduced.value).toBeNull();
        expect(recovery.level.value).toBe('balanced');
        expect(recovery.notice.value).toBeNull();
        expect(apply).not.toHaveBeenCalled();
    });

    it('goes down from the new choice at the next loss', () => {
        const { recovery, preference } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        preference.value = 'balanced';
        expect(loseAndRestore(recovery)).toBe(true);
        expect(recovery.level.value).toBe('saver');
    });

    it('applies a change of the preference to the level in effect', () => {
        const { apply, preference } = make('high');
        preference.value = 'saver';
        expect(apply).toHaveBeenCalledWith('saver');
    });

    it('stops following the preference with its scope', () => {
        const { apply, preference, scope } = make('high');
        scope.stop();
        preference.value = 'saver';
        expect(apply).not.toHaveBeenCalled();
    });
});
