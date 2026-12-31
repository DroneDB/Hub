<template>
    <div role="group" aria-labelledby="brand-colour-label">
        <span id="brand-colour-label" class="d-block mb-1 fw-semibold">Accent colour</span>
        <div class="d-flex flex-wrap align-items-center gap-3">
            <ColorSwatchPicker v-model="model" label="Accent colour" :swatches="SWATCHES" :disabled="locked" />
            <InputText v-model.trim="model" class="brand-hex" aria-label="Accent colour as a hex value" maxlength="7" spellcheck="false"
                       autocomplete="off" :readonly="locked" :invalid="!!error" :aria-invalid="error ? 'true' : undefined"
                       :aria-describedby="error ? 'brand-colour-error' : undefined" />
        </div>
        <FieldError id="brand-colour-error" :message="error" />

        <MessageBox v-if="corrections.length" severity="info" class="mt-2" data-shades>
            <p class="mb-1">Buttons keep your colour. Where it would be hard to read, the pages use a shade of it:</p>
            <ul class="brand-shades">
                <li v-for="shade in corrections" :key="`${shade.theme}-${shade.use}`">
                    {{ USES[shade.use] }} on {{ shade.theme }} pages:
                    <span class="brand-shade" :style="{ background: shade.color }" aria-hidden="true" />
                    <span class="text-selectable">{{ shade.color }}</span>
                </li>
            </ul>
        </MessageBox>
    </div>
</template>

<script setup>
/**
 * BrandColorField - the accent colour of a brand: some colours to start from, any other one, and what the pages do where
 * the colour itself would be hard to read (libs/branding/accent.js).
 */
import { computed } from 'vue';
import InputText from 'primevue/inputtext';
import ColorSwatchPicker from '@/components/ColorSwatchPicker.vue';
import FieldError from '@/components/FieldError.vue';
import MessageBox from '@/components/MessageBox.vue';
import { brandColors, isAccentColor } from '@/libs/branding/accent';

defineOptions({ name: 'BrandColorField' });

const SWATCHES = ['#0f766e', '#1d4ed8', '#be185d', '#facc15'];
const USES = { text: 'Links, icons, small text and the focus ring', edge: 'The edge of the buttons' };

const model = defineModel({ type: String, required: true });
defineProps({
    error: { type: String, default: '' },
    /** The colour cannot change now: a request runs */
    locked: { type: Boolean, default: false }
});

const corrections = computed(() => (isAccentColor(model.value) ? brandColors(model.value).corrections : []));
</script>

<style scoped>
.brand-hex {
    width: 8rem;
}

.brand-shades {
    margin: 0;
    padding-left: var(--ddb-spacing-lg);
}

.brand-shade {
    display: inline-block;
    width: 0.875rem;
    height: 0.875rem;
    margin: 0 var(--ddb-spacing-xs);
    border-radius: var(--ddb-radius-sm);
    border: var(--ddb-border-width) solid var(--ddb-border-medium);
    vertical-align: -0.125rem;
}
</style>
