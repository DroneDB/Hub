<template>
    <section class="plan-feature" aria-labelledby="plan-feature-title">
        <h1 id="plan-feature-title">{{ title }}</h1>
        <p><slot /></p>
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
    title: { type: String, required: true }
});
</script>

<style scoped>
.plan-feature {
    max-width: var(--ddb-prose-max);
    margin: 0 auto;
    padding: var(--ddb-spacing-xl) var(--ddb-spacing-md);
    text-align: center;
}
</style>
