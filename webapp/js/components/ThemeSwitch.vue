<template>
    <SelectButton v-model="appearance" :options="options" option-label="label" option-value="value"
                  :allow-empty="false" size="small" class="theme-switch" aria-label="Theme" :pt="pt">
        <template #option="{ option }">
            <i :class="option.icon" :title="option.label" aria-hidden="true" />
            <span class="visually-hidden">{{ option.label }}</span>
        </template>
    </SelectButton>
</template>

<script setup>
/**
 * ThemeSwitch - System, Light or Dark in one click: the Appearance preference of this device, which
 * libs/colorScheme.js applies at once, in every tab. The Appearance tab of the preferences sets the same value.
 *
 * In the user menu (`in-menu`) the buttons take no focus: the menu's list keeps it, and the header
 * changes the theme from the keyboard (the arrow keys on the Theme row). Elsewhere they are ordinary buttons.
 */
import { computed } from 'vue';
import SelectButton from 'primevue/selectbutton';
import { useChoicePreference } from '@/composables/usePreference';
import { PREF } from '@/libs/preferences';
import { APPEARANCES } from '@/libs/colorScheme';

defineOptions({ name: 'ThemeSwitch' });

const props = defineProps({
    /** Inside the user menu, whose list keeps the focus */
    inMenu: { type: Boolean, default: false }
});

const appearance = useChoicePreference(PREF.APPEARANCE);
// SelectButton takes a mutable list
const options = [...APPEARANCES];

// In the menu a press neither takes the focus from the menu's list (its keys would stop) nor reaches the
// menu's item, which would close the menu; Tab does not stop on the buttons
const pt = computed(() => (props.inMenu
    ? {
        pcToggleButton: {
            root: {
                tabindex: '-1',
                onMousedown: (/** @type {MouseEvent} */ event) => event.preventDefault(),
                onClick: (/** @type {MouseEvent} */ event) => event.stopPropagation()
            }
        }
    }
    : undefined));
</script>

<style scoped>
.theme-switch {
    flex-shrink: 0;
    white-space: nowrap;
}
</style>
