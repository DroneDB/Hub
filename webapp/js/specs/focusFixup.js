/**
 * The browser's focus fixup in a spec: a focused control that disables loses the focus to the body, with a focusout that
 * has no relatedTarget and finds the control already disabled. jsdom keeps the focus on a disabled control, so the spec
 * does both steps itself.
 * @param {HTMLButtonElement} control the focused control, disabled or about to be
 */
export function disableUnderFocus(control) {
    // Off the control while it can still lose the focus (jsdom's blur does nothing on a disabled control)
    control.disabled = false;
    const quiet = e => e.stopImmediatePropagation();
    window.addEventListener('focusout', quiet, { capture: true, once: true });
    control.blur();
    window.removeEventListener('focusout', quiet, { capture: true });
    control.disabled = true;
    control.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
}
