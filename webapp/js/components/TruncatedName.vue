<template>
    <span class="truncated-name" :title="text"><span class="truncated-name-start">{{ parts.start }}</span><span class="truncated-name-end">{{ parts.end }}</span></span>
</template>

<script setup>
/**
 * TruncatedName - a file or folder name on one line, as wide as its box: when the box is too narrow the
 * ellipsis goes in the middle, so the end of the name and its extension always show
 * ('DJI_2023101... _final.tif'). The whole name is the tooltip. The parent sets the font and gives the
 * box a width (a flex item with min-width: 0 is enough).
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
    display: flex;
    min-width: 0;
    white-space: pre;
}

.truncated-name-start {
    overflow: hidden;
    text-overflow: ellipsis;
}

.truncated-name-end {
    flex: none;
}
</style>
