<template>
    <div class="viewer-title">
        <RouterLink v-if="backTo" :to="backTo" class="viewer-back" :title="backLabel" :aria-label="backLabel">
            <i class="fa-solid fa-arrow-left" />
        </RouterLink>
        <span v-if="name" class="viewer-name" :title="name">{{ name }}</span>
        <!-- A state of what is shown, after its name -->
        <slot />
    </div>
</template>

<script setup>
/**
 * ViewerTitle - the way back and the name of what a viewer shows, on a dark surface that stands over the view in place
 * of a view bar (ViewerShell's `title-place`, or a viewer that draws it inside its own element). A long name ends with
 * an ellipsis and has its full text as tooltip.
 */
defineProps({
    /** Where the back button goes; no button when null */
    backTo: { type: [String, Object], default: null },
    /** The accessible name and tooltip of the back button */
    backLabel: { type: String, default: 'Back to the dataset' },
    /** The name of the file or view; none when empty */
    name: { type: String, default: '' }
});
</script>

<style scoped lang="scss">
@use '../../css/overlay-button' as *;

.viewer-title {
    @include overlay-surface;

    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    // A name longer than this is cut, so that tools fit beside it
    max-width: min(22rem, 100%);
    padding: 0.25rem;
    pointer-events: auto;
}

.viewer-back {
    @include toolbar-button;

    text-decoration: none;
}

// As high as a button, so the title is as high as a toolbar with or without one
.viewer-name {
    min-width: 0;
    overflow: hidden;
    padding: 0 0.5rem 0 0.25rem;
    font-size: var(--ddb-font-size-sm, 0.8rem);
    font-weight: 600;
    line-height: 2.25rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
