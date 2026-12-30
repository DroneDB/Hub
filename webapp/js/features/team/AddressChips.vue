<template>
    <div class="address-chips" :class="{ invalid }">
        <span v-for="address in modelValue" :key="address" class="address-chip" :class="{ wrong: wrong.includes(address) }">
            <span class="address-text">{{ address }}</span>
            <button type="button" class="address-remove" :aria-label="`Remove ${address}`" :disabled="readonly" @click="remove(address)">
                <i class="fa-solid fa-xmark" aria-hidden="true" />
            </button>
        </span>
        <input :id="inputId" ref="input" v-model="text" type="text" class="address-input" autocomplete="off" spellcheck="false"
               autocapitalize="none" :placeholder="modelValue.length ? 'Add another' : 'name@example.com'" :readonly="readonly"
               :aria-invalid="invalid ? 'true' : undefined" :aria-describedby="describedby"
               @keydown="onKey" @input="onInput" @blur="commit">
    </div>
</template>

<script setup>
/**
 * AddressChips - the field of the addresses of an invitation: each address becomes a chip when it is followed by Enter,
 * a comma, a semicolon or a space, or when the field loses the focus. Backspace in the empty field takes the last one
 * away.
 */
import { computed, ref } from 'vue';
import { splitAddresses, wrongAddresses } from '@/libs/team/invitations';

defineOptions({ name: 'AddressChips' });

const props = defineProps({
    modelValue: { type: /** @type {import('vue').PropType<string[]>} */ (Array), required: true },
    inputId: { type: String, required: true },
    invalid: { type: Boolean, default: false },
    readonly: { type: Boolean, default: false },
    describedby: { type: String, default: undefined }
});
const emit = defineEmits(['update:modelValue']);

const input = ref(/** @type {HTMLInputElement|null} */ (null));
// What is typed and is no chip yet
const text = ref('');
const wrong = computed(() => wrongAddresses(props.modelValue));

function commit() {
    const typed = splitAddresses(text.value);
    if (typed.length === 0) return;
    text.value = '';
    emit('update:modelValue', splitAddresses([...props.modelValue, ...typed].join(' ')));
}

/** @param {string} address */
function remove(address) {
    emit('update:modelValue', props.modelValue.filter(other => other !== address));
    input.value?.focus();
}

/** @param {KeyboardEvent} event */
function onKey(event) {
    if (['Enter', ',', ';', ' '].includes(event.key) && text.value.trim()) {
        // The key ends the address: it is not typed, and Enter does not send the form
        event.preventDefault();
        commit();
    } else if (event.key === 'Backspace' && !text.value && props.modelValue.length) {
        event.preventDefault();
        emit('update:modelValue', props.modelValue.slice(0, -1));
    }
}

// Several addresses pasted at once
function onInput() {
    if (/[\s,;]\S/.test(text.value.trim())) commit();
}

defineExpose({ focus: () => input.value?.focus() });
</script>

<style scoped>
.address-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    padding: var(--ddb-spacing-xs);
    border: var(--ddb-border-width) solid var(--p-inputtext-border-color);
    border-radius: var(--ddb-radius-md);
    background: var(--p-inputtext-background);
    cursor: text;
}

.address-chips:focus-within {
    outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
    outline-offset: var(--ddb-focus-ring-offset);
}

.address-chips.invalid {
    border-color: var(--ddb-danger);
}

.address-chip {
    display: inline-flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    min-width: 0;
    padding: 0.125rem var(--ddb-spacing-sm);
    border: var(--ddb-border-width) solid transparent;
    border-radius: var(--ddb-radius-sm);
    background: var(--p-primary-50);
    font-size: var(--ddb-font-size-sm);
}

.address-chip.wrong {
    border-color: var(--ddb-danger);
}

.address-text {
    overflow-wrap: anywhere;
}

.address-remove {
    display: inline-flex;
    padding: 0.25rem;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
}

/* The field itself draws no box: the one around the chips is its box */
.address-input {
    flex: 1 1 10rem;
    min-width: 0;
    padding: var(--ddb-spacing-xs);
    border: 0;
    background: transparent;
    color: var(--p-inputtext-color);
    font: inherit;
    outline: none;
}
</style>
