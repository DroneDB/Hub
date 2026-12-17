<template>
    <button type="button" class="btn-reset sort-header" :aria-label="ariaLabel" @click="emit('sort', column)">
        {{ label }}
        <i v-if="active" class="fa-solid" :class="direction === 'asc' ? 'fa-angle-up' : 'fa-angle-down'" aria-hidden="true" />
    </button>
</template>

<script setup>
/**
 * SortHeader - a clickable column header that shows the sort direction. The whole header cell takes the click: the
 * button stretches its hit area over the cell it is in (the docs: click the name of a column to sort the list), and the
 * keyboard reaches it as the button it is.
 *
 *   <SortHeader label="Name" column="name" :sort-column="sortColumn" :direction="sortDirection" @sort="sortBy" />
 */
import { computed } from 'vue';

const props = defineProps({
    label: { type: String, required: true },
    column: { type: String, required: true },
    /** Column the list is sorted by */
    sortColumn: { type: String, default: '' },
    direction: { type: String, default: 'asc' }
});

const emit = defineEmits(['sort']);

const active = computed(() => props.sortColumn === props.column);

const ariaLabel = computed(() => {
    if (!active.value) return `Sort by ${props.label}`;
    return `${props.label}, sorted ${props.direction === 'asc' ? 'ascending' : 'descending'}`;
});
</script>

<style scoped>
.sort-header {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-weight: inherit;
}

/* The hit area of the button is the whole header cell: a click anywhere in it is a click on the button */
.sort-header::after {
    content: '';
    position: absolute;
    inset: 0;
}

.sort-header:hover {
    color: var(--ddb-primary);
}
</style>

<style>
/* The cell of a sort button holds its hit area (SortHeader) */
th:has(.sort-header) {
    position: relative;
    cursor: pointer;
}
</style>
