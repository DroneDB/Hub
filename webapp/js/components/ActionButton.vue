<template>
    <Button v-reason-tooltip="reasonText" v-bind="$attrs" :icon="icon" :label="showLabel ? label : undefined" :aria-label="label"
            :title="reasonText ? undefined : label"
            :aria-disabled="disabled ? 'true' : undefined" :aria-describedby="describedBy"
            :aria-pressed="pressed === undefined ? undefined : String(!!pressed)"
            :class="{ 'action-disabled': disabled }" @click="onClick">
        <template v-if="$slots.default" #default>
            <slot />
        </template>
    </Button>
    <span v-if="describedBy" :id="reasonId" class="visually-hidden">{{ disabledReason }}</span>
</template>

<script>
import { useId } from 'vue';
import Button from 'primevue/button';
import { vReasonTooltip } from '@/libs/reasonTooltip';

/**
 * ActionButton - a button of an action that may not apply now: the one pattern of a disabled
 * action. A disabled action stays focusable (aria-disabled, not disabled) and says why,
 * through aria-describedby (a hidden text) and the tooltip of libs/reasonTooltip.js, which shows on hover,
 * on keyboard focus and on a click or a tap; a click on it does nothing else. An action that is on has its
 * name as the browser's title. A toggle gives `pressed` (aria-pressed).
 *
 * Props:
 *   label          - the action's name (the accessible name; shown with `showLabel`)
 *   icon           - a Font Awesome class
 *   disabled       - the action does not apply now
 *   disabledReason - why (read by screen readers and shown as the tooltip)
 *   pressed        - a toggle's state; leave undefined for a plain button
 *   showLabel      - show the label next to the icon
 * A default slot replaces the button's content (the icon and the label); the label stays its name.
 * Other attributes (severity, size, text...) go to the PrimeVue Button.
 */
export default {
    name: 'ActionButton',
    components: { Button },
    directives: { reasonTooltip: vReasonTooltip },
    inheritAttrs: false,
    props: {
        label: { type: String, required: true },
        icon: { type: String, default: undefined },
        disabled: { type: Boolean, default: false },
        disabledReason: { type: String, default: '' },
        pressed: { type: Boolean, default: undefined },
        showLabel: { type: Boolean, default: false }
    },
    emits: ['click'],
    setup() {
        return { reasonId: useId() };
    },
    computed: {
        describedBy() {
            return this.disabled && this.disabledReason ? this.reasonId : undefined;
        },
        // The text of the tooltip of a disabled action; empty when there is no reason to say
        reasonText() {
            return this.disabled && this.disabledReason ? `${this.label}: ${this.disabledReason}` : '';
        }
    },
    methods: {
        onClick(e) {
            if (this.disabled) {
                e.preventDefault();
                return;
            }
            this.$emit('click', e);
        }
    }
};
</script>

<style scoped>
.action-disabled {
    opacity: var(--p-disabled-opacity, 0.6);
    cursor: default;
}
</style>
