<template>
    <div class="brand-file" role="group" :aria-labelledby="`${id}-label`" :aria-describedby="error ? `${id}-error` : undefined">
        <span :id="`${id}-label`" class="d-block mb-1 fw-semibold">
            {{ label }}<span v-if="required" class="brand-required" aria-hidden="true"> *</span>
        </span>
        <div class="d-flex flex-wrap align-items-center gap-2">
            <!-- The image on the page colour of the theme it is for, whatever the theme of this page -->
            <span v-if="url" class="brand-file-box" :style="{ background: SURFACES[theme].page }">
                <img :src="url" :alt="label">
            </span>
            <ActionButton severity="secondary" outlined size="small" icon="fa-solid fa-upload" show-label
                          :label="url ? `Replace ${noun}` : `Upload ${noun}`" :disabled="busy"
                          disabled-reason="An image is being prepared or sent" @click="input?.click()" />
            <Button v-if="url" severity="secondary" text size="small" :label="`Remove`" :aria-label="`Remove ${label.toLowerCase()}`"
                    :disabled="busy" @click="emit('remove')" />
        </div>
        <input ref="input" type="file" hidden accept="image/*" :aria-label="`${label} file`" @change="onChosen">
        <small v-if="preparing" class="d-block mt-1 text-muted" role="status">Preparing the image…</small>
        <small v-if="hint" class="d-block mt-1 text-muted">{{ hint }}</small>
        <FieldError :id="`${id}-error`" :message="error" />
    </div>
</template>

<script setup>
/** BrandFileField - one image of a brand: what the draft has of it, Upload or Replace, and Remove. */
import { ref, useId } from 'vue';
import Button from 'primevue/button';
import ActionButton from '@/components/ActionButton.vue';
import FieldError from '@/components/FieldError.vue';
import { SURFACES } from '@/libs/branding/accent';

defineOptions({ name: 'BrandFileField' });

defineProps({
    label: { type: String, required: true },
    /** What the buttons call it: 'logo' or 'icon' */
    noun: { type: String, default: 'logo' },
    required: { type: Boolean, default: false },
    /** The address of the image as the draft has it, null without one */
    url: { type: String, default: null },
    /** The theme whose page the image is drawn on */
    theme: { type: String, default: 'light' },
    hint: { type: String, default: '' },
    error: { type: String, default: '' },
    busy: { type: Boolean, default: false },
    preparing: { type: Boolean, default: false }
});
const emit = defineEmits({
    choose: file => file instanceof File,
    remove: null
});

const id = useId();
const input = ref(/** @type {HTMLInputElement|null} */ (null));

/** @param {Event} event */
function onChosen(event) {
    const field = /** @type {HTMLInputElement} */ (event.target);
    const [file] = field.files ?? [];
    // Choosing the same file again must still fire a change
    field.value = '';
    if (file) emit('choose', file);
}
</script>

<style scoped>
.brand-required {
    color: var(--ddb-danger);
}

.brand-file-box {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 3.5rem;
    max-width: 100%;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    border: var(--ddb-border-width) solid var(--ddb-border);
    border-radius: var(--ddb-radius-md);
}

.brand-file-box img {
    max-width: 12rem;
    max-height: 2.5rem;
    min-width: 0;
}
</style>
