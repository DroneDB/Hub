<template>
    <div class="crs-field d-flex flex-column gap-2">
        <InputText :name="name" placeholder="EPSG:32632, or WKT" aria-label="Coordinate system (EPSG code or WKT)" autocomplete="off"
                   v-bind="valueBindings" :disabled="disabled"
                   :invalid="!!error" :aria-invalid="error ? 'true' : undefined"
                   :aria-describedby="error ? 'set-crs-error' : 'set-crs-help'" fluid />
        <!-- A text of the wrong form is told here before a request; a text of the right form that the server refuses
             (an EPSG code that does not exist, a WKT that does not parse) gets the server's error here too -->
        <FieldError id="set-crs-error" :message="error" />
        <small v-if="!error" id="set-crs-help" class="help-text"><slot /></small>
    </div>
</template>

<script setup>
/**
 * CrsField - the field of a coordinate system (an EPSG code, a number read as one, or WKT) with its error and its help.
 * The field is named by its error (`aria-invalid` and `aria-describedby` point to the message under it, or to the help
 * while there is none).
 *
 * Inside a PrimeVue Form the field is the form's `name` field and takes its value from the form; elsewhere it is
 * the one of `v-model`.
 */
import { computed } from 'vue';
import InputText from 'primevue/inputtext';
import FieldError from '@/components/FieldError.vue';

const props = defineProps({
    modelValue: { type: String, default: undefined },
    /** The name the form registers the field by */
    name: { type: String, default: 'crs' },
    /** What is wrong with the text, shown under the field */
    error: { type: String, default: '' },
    disabled: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue']);

// A form's field has no value of its own here: it would take the place of the form's
const valueBindings = computed(() => (props.modelValue === undefined ? {} : {
    modelValue: props.modelValue,
    'onUpdate:modelValue': value => emit('update:modelValue', value)
}));
</script>

<style scoped>
.help-text {
    color: var(--p-text-muted-color);
    font-size: 0.8rem;
}
</style>
