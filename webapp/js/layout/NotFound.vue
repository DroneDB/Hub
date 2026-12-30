<template>
    <!-- On a customer's site, also the page of anything that is not the customer's -->
    <div v-if="site" class="page-scroll">
        <SiteMessage title="Not found" icon="fa-solid fa-magnifying-glass">
            There is no such page on this site.
            <template #action>
                <Button as="router-link" :to="{ name: 'Organizations' }" label="Back to the organizations" class="site-action" />
            </template>
        </SiteMessage>
    </div>
    <!-- The page itself: it scrolls in <main> (.page-scroll, app.scss) -->
    <ResourceState v-else kind="not-found" resource="page" :name="$route.path" class="page-scroll" />
</template>

<script setup>
/**
 * NotFound - the page of an address that matches no route: the "not found" state of
 * ResourceState, with the ways out of every missing thing. On a customer's site it says only that the site has no such
 * page.
 */
import Button from 'primevue/button';
import ResourceState from '@/components/ResourceState.vue';
import SiteMessage from '@/components/SiteMessage.vue';
import { currentSite } from '@/libs/branding/site';

defineOptions({ name: 'NotFound' });

const site = currentSite();
</script>

<style scoped>
.site-action {
    text-decoration: none;
}
</style>
