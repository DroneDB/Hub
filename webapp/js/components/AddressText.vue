<template>
    <template v-for="(part, i) in breakInAddress(address)" :key="i"><wbr v-if="i > 0">{{ part }}</template>
</template>

<script setup>
/** AddressText - an e-mail address (or a name that can be one) that a narrow cell breaks after its @ and dots. */
import { breakInAddress } from '@/libs/responsiveColumns';

defineOptions({ name: 'AddressText' });

defineProps({
    address: { type: String, required: true }
});
</script>
