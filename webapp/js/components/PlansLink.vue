<template>
    <a v-if="url" class="plans-link" :href="url" target="_blank" rel="noopener">See the plans</a>
</template>

<script setup>
/** PlansLink - the link to the plans page, shown where a plan stops something; nothing without a configured address. */
import { plansUrl } from '@/libs/legalLinks';

defineOptions({ name: 'PlansLink' });

const url = plansUrl();
</script>
