import { describe, it, expect, vi } from 'vitest';
import { ref, effectScope } from 'vue';
import { useDetailRecovery, RESTORING_TEXT, FAILED_TEXT, OPEN_FAILED_TEXT, REDUCED_TEXT } from './useDetailRecovery';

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
        const { recovery, apply, reload } = make();
        recovery.lost();
        // The restore may never come, or the model may never open again: the Reload is there from the loss
        expect(recovery.notice.value).toEqual({ severity: 'info', text: RESTORING_TEXT, action: { label: 'Reload', run: reload } });
        expect(recovery.level.value).toBe('high');
        expect(apply).not.toHaveBeenCalled();
    });

    it('opens the model again one level lower when the context is back, and applies it before anything is made', () => {
        const { recovery, apply, reload } = make('high');
        expect(loseAndRestore(recovery)).toBe(true);
        expect(recovery.level.value).toBe('balanced');
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply).toHaveBeenCalledWith('balanced');
        // Still restoring until the model is open again
        expect(recovery.notice.value).toEqual({ severity: 'info', text: RESTORING_TEXT, action: { label: 'Reload', run: reload } });
        recovery.opened();
        expect(recovery.notice.value).toEqual({
            severity: 'warn', text: REDUCED_TEXT, action: { label: 'Back to High', run: expect.any(Function) }, dismiss: expect.any(Function)
        });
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

    it('lets the notice of the reduction be dismissed: the detail stays reduced, and the next reduction tells the user again', () => {
        const { recovery, apply } = make('high');
        loseAndRestore(recovery);
        recovery.opened();
        apply.mockClear();
        recovery.notice.value.dismiss();
        expect(recovery.notice.value).toBeNull();
        expect(recovery.level.value).toBe('balanced');
        expect(apply).not.toHaveBeenCalled();

        recovery.lost();
        expect(recovery.notice.value.text).toBe(RESTORING_TEXT);
        recovery.restored();
        recovery.opened();
        expect(recovery.notice.value.text).toBe(REDUCED_TEXT);
        expect(recovery.level.value).toBe('saver');
    });

    it('says what it knows and not why the context went: a lack of memory, a driver reset and too many contexts look the same', () => {
        for (const text of [RESTORING_TEXT, FAILED_TEXT, OPEN_FAILED_TEXT, REDUCED_TEXT]) expect(text).not.toMatch(/memory/i);
        expect(RESTORING_TEXT).toBe('The browser took the graphics context away. Restoring the model...');
        expect(FAILED_TEXT).toBe('The browser took the graphics context away and the model could not be restored. Reload the page to try again.');
        expect(OPEN_FAILED_TEXT).toBe('The model could not be opened. Reload the page to try again.');
        expect(REDUCED_TEXT).toBe('Detail reduced on this device to keep the model open');
    });

    describe('when the user chooses another detail while the context is gone', () => {
        it.each([
            // chosen, chosen while lost, opened again at, notice afterwards
            ['high', 'saver', 'saver', null],
            ['high', 'balanced', 'balanced', null],
            ['balanced', 'high', 'saver', 'Back to High'],
            ['balanced', 'saver', 'saver', null]
        ])('lost at %s, %s chosen: the model is opened again at %s, the coarser of the choice and the level below the lost one', (chosen, choice, level, action) => {
            const { recovery, preference, apply } = make(chosen);
            recovery.lost();
            preference.value = choice;
            expect(recovery.state.value).toBe('lost');
            expect(recovery.restored()).toBe(true);
            expect(recovery.level.value).toBe(level);
            expect(apply).toHaveBeenLastCalledWith(level);
            recovery.opened();
            expect(recovery.notice.value?.action.label ?? null).toBe(action);
        });

        it('goes below the reduced level that was lost, not below the new choice', () => {
            const { recovery, preference } = make('high');
            loseAndRestore(recovery);
            recovery.opened();
            // Lost at Balanced, which a loss had reduced it to
            recovery.lost();
            preference.value = 'balanced';
            expect(recovery.restored()).toBe(true);
            expect(recovery.level.value).toBe('saver');
            recovery.opened();
            expect(recovery.notice.value.action.label).toBe('Back to Balanced');
        });

        it('takes the level at the loss, also when the event of the loss comes again', () => {
            const { recovery, preference } = make('balanced');
            recovery.lost();
            preference.value = 'high';
            recovery.lost();
            recovery.restored();
            expect(recovery.level.value).toBe('saver');
        });

        it('stays final when the lowest detail was lost', () => {
            const { recovery, preference } = make('saver');
            recovery.lost();
            preference.value = 'high';
            expect(recovery.restored()).toBe(false);
            expect(recovery.notice.value.text).toBe(FAILED_TEXT);
        });
    });

    describe('when the model cannot be opened', () => {
        it('ends with a Reload when it cannot be opened again, and ignores the context from then on', () => {
            const { recovery, apply, reload } = make('high');
            loseAndRestore(recovery);
            apply.mockClear();
            recovery.openFailed();
            const failed = { severity: 'error', text: OPEN_FAILED_TEXT, action: { label: 'Reload', run: reload } };
            expect(recovery.notice.value).toEqual(failed);
            expect(loseAndRestore(recovery)).toBe(false);
            expect(recovery.notice.value).toEqual(failed);
            expect(apply).not.toHaveBeenCalled();
        });

        it('ends also when the first open fails: no loss makes it say the detail is reduced', () => {
            const { recovery, apply } = make('high');
            recovery.openFailed();
            expect(loseAndRestore(recovery)).toBe(false);
            expect(recovery.notice.value.text).toBe(OPEN_FAILED_TEXT);
            expect(recovery.level.value).toBe('high');
            expect(apply).not.toHaveBeenCalled();
        });

        it('stays failed when a model says it is open after that', () => {
            const { recovery } = make('saver');
            recovery.lost();
            recovery.opened();
            expect(recovery.state.value).toBe('failed');
        });
    });

    it('stops following the preference with its scope', () => {
        const { apply, preference, scope } = make('high');
        scope.stop();
        preference.value = 'saver';
        expect(apply).not.toHaveBeenCalled();
    });
});
