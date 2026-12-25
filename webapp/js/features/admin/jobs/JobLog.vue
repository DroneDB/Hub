<template>
    <!-- Focusable: the keyboard scrolls it -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <pre ref="box" class="job-log" tabindex="0" role="log" aria-label="Log" @scroll.passive="onScroll">{{ shown }}</pre>
</template>

<script setup>
/**
 * JobLog - the lines of a log, which follows their end while the reader is at it. The time the Registry writes at the
 * start of a task's line is UTC: it shows in local time, like the other times of the job.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { localLineTimes } from '@/features/tasks/logTail';

defineOptions({ name: 'JobLog' });
const props = defineProps({ lines: { type: /** @type {import('vue').PropType<string[]>} */ (Array), required: true } });

/** This close to the end counts as at it (px) */
const AT_END = 60;

const box = ref(/** @type {HTMLElement|null} */ (null));
let follow = true;

const shown = computed(() => localLineTimes(props.lines.join('\n')));

function toEnd() {
    if (follow && box.value) box.value.scrollTop = box.value.scrollHeight;
}

function onScroll() {
    const el = box.value;
    if (el) follow = el.scrollHeight - el.scrollTop - el.clientHeight < AT_END;
}

onMounted(toEnd);
watch(shown, () => nextTick(toEnd));
</script>

<style scoped>
.job-log {
    max-height: 20rem;
    overflow: auto;
    margin: 0;
    padding: var(--ddb-spacing-md);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-console-bg);
    color: var(--ddb-console-text);
    font-size: 0.8rem;
    white-space: pre-wrap;
    word-break: break-word;
}
</style>
