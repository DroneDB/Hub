<template>
    <section class="plan-feature" aria-labelledby="plan-feature-title">
        <h2 id="plan-feature-title">{{ title }}</h2>
        <ul v-if="points.length" class="plan-feature-points">
            <li v-for="point in points" :key="point"><i class="fa-solid fa-check" aria-hidden="true" />{{ point }}</li>
        </ul>
        <slot />
        <p class="plan-feature-note">{{ detail ? `Your plan does not include this. ${detail}` : 'Your plan does not include this.' }}</p>
        <PlansLink button />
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
    /** What the feature lets the user do */
    title: { type: String, required: true },
    /** The same, point by point */
    points: { type: /** @type {import('vue').PropType<string[]>} */ (Array), default: () => [] },
    /** A sentence after "Your plan does not include this." */
    detail: { type: String, default: '' }
});
</script>

<style scoped>
.plan-feature {
    max-width: var(--ddb-prose-max);
    padding: var(--ddb-spacing-xl) 0;
}

.plan-feature h2 {
    margin-top: 0;
}

.plan-feature-points {
    list-style: none;
    padding: 0;
}

.plan-feature-points li {
    display: flex;
    align-items: baseline;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) 0;
}

.plan-feature-points i {
    color: var(--p-primary-color);
}

.plan-feature-note {
    color: var(--ddb-text-secondary);
}
</style>
