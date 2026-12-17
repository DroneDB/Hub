<template>
    <div class="panel-note" :class="`panel-note--${severity}`">
        <span class="panel-note-icon" aria-hidden="true"><i :class="severityIcon(severity)" /></span>
        <div class="panel-note-text"><slot /></div>
        <slot name="action" />
    </div>
</template>

<script setup>
/**
 * PanelNote - what a dark panel over the map (.analysis-panel) has to say: the MessageBox of those panels, in their
 * colours and their small text, with the same icon for the same severity. A note says nothing on its own to a screen reader:
 * the host gives it a role (alert, status) when it shows up after an action.
 *
 *   <PanelNote severity="error" role="alert">The volume could not be computed.</PanelNote>
 *
 * The `action` slot is at the end of the line: the button that clears what the note is about.
 */
import { severityIcon } from '@/libs/severityIcons';

defineProps({
    severity: { type: String, default: 'info', validator: (/** @type {string} */ v) => ['info', 'warn', 'error'].includes(v) }
});
</script>

<style scoped>
/* --note: the colour of the icon, --note-rgb: the tint and the edge of the note */
.panel-note {
    --note: var(--panel-info);
    --note-rgb: var(--ddb-glass-rgb);

    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid rgba(var(--note-rgb), 0.2);
    border-radius: 4px;
    background: rgba(var(--note-rgb), 0.08);
    color: var(--panel-text-soft);
    font-size: 0.75rem;
    line-height: 1.3;
}

.panel-note--warn {
    --note: var(--panel-warn);
    --note-rgb: var(--panel-warn-rgb);

    color: var(--panel-warn-text);
}

.panel-note--error {
    --note: var(--panel-error-text);
    --note-rgb: var(--panel-danger-rgb);

    color: var(--panel-error-text);
}

/* On the first line of the text */
.panel-note-icon {
    display: flex;
    flex: none;
    align-items: center;
    height: 1lh;
    color: var(--note);
}

.panel-note-text {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}
</style>
