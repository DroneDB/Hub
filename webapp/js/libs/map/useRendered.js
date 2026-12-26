// @ts-check
/**
 * Whether an element over a map has a box. The tabs of the dataset page hide the map tab with display: none, and what
 * stays open on it (a popup, the video player) must then neither take Escape from the tab on show nor go on playing.
 */
import { onMounted, ref } from 'vue';
import { useResizeObserver } from '@/composables/useEventListener';

/**
 * @param {import('vue').Ref<any>} element  a template ref
 * @returns {import('vue').Ref<boolean>}
 */
export function useRendered(element) {
    const rendered = ref(true);
    onMounted(() => useResizeObserver(element.value, /** @param {any[]} entries */ entries => {
        rendered.value = entries.some(entry => entry.contentRect.width > 0 || entry.contentRect.height > 0);
    }));
    return rendered;
}
