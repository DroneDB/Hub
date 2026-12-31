<template>
    <div class="page-heading">
        <span class="icon-tile d-none d-sm-flex" aria-hidden="true"><i :class="icon" /></span>
        <div class="page-heading-identity">
            <h1>{{ title }}</h1>
            <p class="page-heading-description d-none d-sm-block">{{ description }}</p>
        </div>
        <slot />
    </div>
</template>

<script setup>
/**
 * PageHeading - the heading of a page of the account: its icon, its title, one line about it, and its actions (the
 * default slot). A phone has the room for the title and the actions only.
 */
defineOptions({ name: 'PageHeading' });

defineProps({
    title: { type: String, required: true },
    description: { type: String, required: true },
    /** A Font Awesome class */
    icon: { type: String, required: true }
});
</script>

<style scoped>
.page-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-md);
    padding-bottom: var(--ddb-spacing-md);
}

/* The actions go to a line of their own where the title has not this much room beside them */
.page-heading-identity {
    flex: 1 1 10rem;
    min-width: 0;
}

.page-heading-identity h1 {
    margin: 0;
}

.page-heading-description {
    margin: 0;
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

/* The line under the heading; a phone has the room for the content only */
@media only screen and (min-width: 576px) {
    .page-heading {
        border-bottom: var(--ddb-border-width) solid var(--ddb-border-separator);
    }
}
</style>
