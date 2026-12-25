<template>
    <button type="button" class="row-open"><slot /></button>
</template>

<script setup>
/** RowOpenButton - the name of a row as a control that reads as the name: the keyboard's way into a row that a click opens. */
defineOptions({ name: 'RowOpenButton' });
</script>

<style scoped>
.row-open {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: bold;
    text-align: start;
    cursor: pointer;
}

.row-open:hover {
    text-decoration: underline;
}
</style>
