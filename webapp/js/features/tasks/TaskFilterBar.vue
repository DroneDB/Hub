<template>
    <!-- Every filter clears the same way: its x, or Clear filters for all of them -->
    <div class="task-filter-bar d-flex gap-2 align-items-center flex-wrap">
        <Select v-for="f in filters" :key="f.key" :model-value="shownValue(f.key)" :aria-label="f.ariaLabel"
                :options="f.options" option-label="label" option-value="value" :placeholder="placeholderOf(f)"
                :filter="!!f.search" show-clear class="filter-select" @update:model-value="value => select(f.key, value)" />
        <Button v-if="filtered" severity="secondary" text icon="fa-solid fa-filter-circle-xmark" label="Clear filters"
                class="clear-filters" @click="emit('clear')" />
        <slot />
    </div>
</template>

<script setup>
/**
 * TaskFilterBar - the filters of a task list, shared by the admin Tasks page and the Tasks tab of a dataset: one list per
 * filter, each with its x, and Clear filters while any of them is set. The page keeps the values and loads the list: the
 * bar tells it the new values (update:modelValue, then change) and the click on Clear filters (clear). What the page shows
 * beside the filters (Refresh, its own buttons) goes in the slot.
 */
import Button from 'primevue/button';
import Select from 'primevue/select';

defineOptions({ name: 'TaskFilterBar' });

const props = defineProps({
    /**
     * The filters, in the order they are shown. The first option of each is the one that filters nothing (value '');
     * its label is the placeholder of the list. search: the list has a search field (a long list, the users)
     */
    filters: {
        type: /** @type {import('vue').PropType<{ key: string, ariaLabel: string, options: { label: string, value: string }[], search?: boolean }[]>} */ (Array),
        required: true
    },
    /** The value of each filter by its key ('' or null: all) */
    modelValue: { type: Object, required: true },
    /** A filter is set: Clear filters is offered */
    filtered: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue', 'change', 'clear']);

/** The label of the option that filters nothing */
const placeholderOf = f => (f.options.find(o => o.value === '') || {}).label || '';

/**
 * The value the list shows: null for a filter that filters nothing (''), so the list shows its placeholder (the label of
 * that option) and no x, which the list shows for any value but null
 * @param {string} key
 */
const shownValue = key => props.modelValue[key] || null;

/** A filter took a value (its x gives null): the page reads the values and loads the list */
function select(key, value) {
    emit('update:modelValue', { ...props.modelValue, [key]: value ?? '' });
    emit('change');
}
</script>

<style scoped>
.filter-select {
    min-width: 12rem;
}

/* On a phone each filter takes the whole row */
@media only screen and (max-width: 575.98px) {
    .filter-select {
        flex: 1 1 100%;
    }
}
</style>
