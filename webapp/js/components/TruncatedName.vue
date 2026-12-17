<template>
    <span class="truncated-name" :title="text"><span class="truncated-name-start">{{ parts.start }}</span><span class="truncated-name-end">{{ parts.end }}</span></span>
</template>

<script setup>
/**
 * TruncatedName - a file or folder name on one line, as wide as its box: when the box is too narrow the
 * ellipsis goes in the middle, so the end of the name and its extension always show
 * ('DJI_2023101... _final.tif'). The whole name is the tooltip. The parent sets the font and gives the
 * box a width (a flex item is enough).
 *
 * The box is never narrower than its end: the start is a column that shrinks to nothing, the end one that does not, and
 * the box's minimum width is its content's (min-content: the end). A parent that let the box shrink below it (a flex item
 * with min-width: 0) made the start collapse and the end overflow onto what follows the name, so a parent sets no
 * min-width on it: the end shows whole, and the cells after the name keep their place.
 *
 *   <TruncatedName :text="file.label" />
 */
import { computed } from 'vue';
import { splitNameEnd } from '@/libs/format';

defineOptions({ name: 'TruncatedName' });

const props = defineProps({
    text: { type: String, default: '' }
});
const parts = computed(() => splitNameEnd(props.text));
</script>

<style scoped>
.truncated-name {
    display: grid;
    grid-template-columns: minmax(0, max-content) max-content;
    min-width: min-content;
    white-space: pre;
}

.truncated-name-start {
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
