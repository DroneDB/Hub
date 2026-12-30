<template>
    <section class="plan-feature" aria-labelledby="plan-feature-title">
        <component :is="heading" id="plan-feature-title">{{ title }}</component>
        <p v-if="$slots.default"><slot /></p>
        <ul v-if="items.length" class="plan-feature-items">
            <li v-for="item in items" :key="item"><i class="fa-solid fa-check" aria-hidden="true" /> {{ item }}</li>
        </ul>
        <p>Your plan does not include it. <PlansLink /></p>
    </section>
</template>

<script setup>
/**
 * PlanFeatureNotice - shown in place of a page whose feature the plan of the user does not include: what the feature is,
 * and where to find a plan that has it. It names no plan: the plans and their names belong to the website.
 */
import PlansLink from '@/components/PlansLink.vue';

defineOptions({ name: 'PlanFeatureNotice' });

defineProps({
    /** The name of the feature */
    title: { type: String, required: true },
    /** The level of the title: h2 on a page that has a title of its own */
    heading: { type: String, default: 'h1' },
    /** What the feature gives, one point each */
    items: { type: Array, default: () => [] }
});
</script>

<style scoped>
.plan-feature {
    max-width: var(--ddb-prose-max);
    margin: 0 auto;
    padding: var(--ddb-spacing-xl) var(--ddb-spacing-md);
    text-align: center;
}

.plan-feature-items {
    display: inline-block;
    margin: 0 0 var(--ddb-spacing-lg);
    padding: 0;
    list-style: none;
    text-align: left;
}

.plan-feature-items li {
    margin-bottom: var(--ddb-spacing-sm);
}

.plan-feature-items i {
    color: var(--ddb-primary);
    margin-inline-end: var(--ddb-spacing-xs);
}
</style>
