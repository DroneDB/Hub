<template>
    <nav v-if="links.length > 0" class="legal-links" aria-label="Legal">
        <a v-for="link in links" :key="link.label" :href="link.href" target="_blank" rel="noopener">{{ link.label }}</a>
    </nav>
</template>

<script setup>
/** LegalLinks - the privacy notice, the terms and the abuse contact of the installation (libs/legalLinks.js). */
import { legalLinks } from '@/libs/legalLinks';

defineOptions({ name: 'LegalLinks' });

const links = legalLinks();
</script>

<style scoped>
.legal-links {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 var(--ddb-spacing-md);
    font-size: var(--ddb-font-size-sm);
}

/* Tall enough to tap */
.legal-links a {
    display: inline-block;
    padding: var(--ddb-spacing-xs) 0;
}
</style>
