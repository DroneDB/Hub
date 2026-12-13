<template>
    <div class="node-line" :data-state="state.kind">
        <div class="node-line-head">
            <strong class="node-title">{{ title }}</strong>
            <Tag v-if="badge" severity="secondary" :value="badge" class="node-badge" data-test="node-badge" />
            <span v-if="host" class="text-muted node-host" data-test="node-host">{{ host }}</span>
            <Tag v-if="state.label" :severity="state.severity || undefined" :icon="state.icon" :value="state.label" class="node-state" data-test="node-state" />
        </div>
        <small v-if="showReason && state.reason" class="text-muted node-reason" data-test="node-reason">{{ state.reason }}</small>
        <!-- The token is a query parameter: on http anyone on the way can read it -->
        <small v-if="insecure" class="node-insecure" data-test="node-insecure"><i class="fa-solid fa-lock-open" aria-hidden="true" /> {{ UNENCRYPTED_WARNING }}</small>
    </div>
</template>

<script setup>
/**
 * ProcessingNodeLine - one processing node as the picker, the organization settings and the import dialog show it:
 * its title, where it comes from (Default, Organization), its host, its one state, the reason of an unverified node,
 * and the warning of an http one. It only shows: the actions belong to the list that has the line.
 *
 *   <ProcessingNodeLine :title="row.title" :badge="row.badge" :host="row.host" :state="row.state" :insecure="row.insecure" />
 */
import Tag from 'primevue/tag';
import { UNENCRYPTED_WARNING } from '@/libs/processingNodes/nodeSentences';

defineProps({
    title: { type: String, required: true },
    /** Default or Organization ('' shows none) */
    badge: { type: String, default: '' },
    /** The host of an organization node */
    host: { type: String, default: '' },
    /** The state (libs/processingNodes/nodeState) */
    state: { type: Object, required: true },
    /** The node is an http address */
    insecure: { type: Boolean, default: false },
    /** The sentence that says why a node is not verified, under the line */
    showReason: { type: Boolean, default: true }
});
</script>

<style scoped>
.node-line {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
}

.node-line-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
}

.node-title {
    overflow-wrap: anywhere;
}

.node-insecure {
    /* A warning is yellow with its dark text */
    align-self: flex-start;
    padding: 0 0.4rem;
    border-radius: 4px;
    background: var(--ddb-warning-bg);
    color: var(--ddb-warning-text);
}
</style>
