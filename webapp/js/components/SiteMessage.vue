<template>
    <section class="site-message" aria-labelledby="site-message-title">
        <span class="icon-tile" aria-hidden="true"><i :class="icon" /></span>
        <h1 id="site-message-title">{{ title }}</h1>
        <p><slot /></p>
        <slot name="action" />
    </section>
</template>

<script setup>
/**
 * SiteMessage - what a page of a customer's site shows in place of its content: an icon, a title, a sentence (the default
 * slot) and the way on (`action`). The title is the page's.
 */
import { watchEffect } from 'vue';
import { setTitle } from '@/libs/utils';

defineOptions({ name: 'SiteMessage' });

const props = defineProps({
    title: { type: String, required: true },
    /** A Font Awesome class */
    icon: { type: String, required: true }
});

watchEffect(() => setTitle(props.title));
</script>

<style scoped>
.site-message {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--ddb-spacing-md);
    max-width: 25rem;
    margin: var(--ddb-spacing-2xl) auto;
    padding: 0 var(--ddb-spacing-md);
    text-align: center;
}

.site-message h1,
.site-message p {
    margin: 0;
}

.site-message p {
    color: var(--ddb-text-secondary);
}
</style>
