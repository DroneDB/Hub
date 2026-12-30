<template>
    <MessageBox v-if="text" severity="warn" data-full>
        {{ text }} <a v-if="url" :href="url" target="_blank" rel="noopener" class="places-plans">see the plans</a><template v-if="url">.</template>
    </MessageBox>
</template>

<script setup>
/**
 * PlacesNotice - why some levels cannot be chosen (the plan has no free editor or viewer place) and what can be done;
 * nothing while there is a place of each kind.
 */
import { computed } from 'vue';
import MessageBox from '@/components/MessageBox.vue';
import { plansUrl } from '@/libs/legalLinks';
import { placesNotice } from '@/libs/team/limits';

defineOptions({ name: 'PlacesNotice' });

const props = defineProps({
    limits: { type: /** @type {import('vue').PropType<import('@/libs/team/limits').Limits>} */ (Object), default: null }
});

const url = plansUrl();
const text = computed(() => placesNotice(props.limits, !!url));
</script>

<style scoped>
.places-plans {
    font-weight: 600;
}
</style>
