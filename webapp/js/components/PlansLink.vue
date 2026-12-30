<template>
    <Button v-if="url && button" as="a" :href="url" target="_blank" rel="noopener" icon="fa-solid fa-arrow-up-right-from-square"
            :label="label" class="plans-link plans-button" />
    <a v-else-if="url" class="plans-link" :href="url" target="_blank" rel="noopener">{{ label }}</a>
</template>

<script setup>
/** PlansLink - the link to the plans page, shown where a plan stops something; nothing without a configured address. */
import Button from 'primevue/button';
import { plansUrl } from '@/libs/legalLinks';

defineOptions({ name: 'PlansLink' });

defineProps({
    /** The link as a button, for a page that offers it as its action */
    button: { type: Boolean, default: false },
    label: { type: String, default: 'See the plans' }
});

const url = plansUrl();
</script>

<style scoped>
/* A link that looks like the other buttons */
.plans-button {
    text-decoration: none;
}
</style>
