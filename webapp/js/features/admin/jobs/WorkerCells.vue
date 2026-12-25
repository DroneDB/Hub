<template>
    <span class="worker-cells" aria-hidden="true">
        <span v-for="i in total" :key="i" class="worker-cell" :class="{ 'is-busy': i <= busy }">
            <i v-if="i <= busy" class="fa-solid fa-gear" />
        </span>
    </span>
</template>

<script setup>
/** WorkerCells - the workers of a queue or of a server, the busy ones filled. The count in words is beside it. */
defineProps({
    busy: { type: Number, default: 0 },
    total: { type: Number, default: 0 }
});
</script>

<style scoped>
.worker-cells {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--ddb-spacing-xs);
}

.worker-cell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: var(--ddb-radius-sm);
    border: var(--ddb-border-width) solid var(--ddb-border-light);
    background: var(--ddb-bg-subtle);
    font-size: var(--ddb-font-size-sm);
}

.worker-cell.is-busy {
    border-color: var(--ddb-primary);
    background: var(--ddb-primary);
    color: var(--ddb-text-on-color);
}
</style>
