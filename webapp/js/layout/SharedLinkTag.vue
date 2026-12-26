<template>
    <span class="shared-link">
        <Tag rounded severity="info" icon="fa-solid fa-link" value="Shared with you" />
        <span v-if="expiresAt" class="shared-link-end">until <time :datetime="expiresAt">{{ formatDateTime(expiresAt) }}</time></span>
    </span>
</template>

<script setup>
/**
 * SharedLinkTag - what the header says in place of the visibility to who reads the dataset through a share link (the
 * dataset is "Private" to everybody else, which would only confuse), with the end of the link, in the visitor's own time
 * zone, when it has one.
 */
import Tag from 'primevue/tag';
import { formatDateTime } from '@/libs/format';

defineOptions({ name: 'SharedLinkTag' });
defineProps({
    /** When the link ends, as the root entry says it (ISO 8601, UTC); null for a link with no end */
    expiresAt: { type: String, default: null }
});
</script>

<style scoped>
.shared-link {
    display: inline-flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    min-height: 2rem;
}

.shared-link-end {
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
    white-space: nowrap;
}

/* On a phone the end goes under the tag: beside it, the two would leave no room for the name of the dataset */
@media screen and (max-width: 575.98px) {
    .shared-link {
        flex-direction: column;
        align-items: flex-start;
        gap: 0;
    }
}
</style>
