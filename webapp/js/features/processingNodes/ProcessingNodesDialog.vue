<template>
    <Window id="processingNodesDialog" title="Processing nodes" modal size-class="dialog-xl" fixed-size close-button cancel-label="Close"
            :enter-confirms="false" @close="emit('close')">
        <div class="processing-nodes">
            <div v-if="loading" class="ui active centered inline loader" role="status" aria-label="Loading the processing nodes" />

            <PrimeMessage v-else-if="loadError" severity="error" role="alert" :closable="false" data-test="load-error">
                <strong>Error</strong>: {{ loadError }}
                <div class="mt-2"><Button severity="secondary" size="small" label="Retry" icon="fa-solid fa-rotate-right" @click="load" /></div>
            </PrimeMessage>

            <PrimeMessage v-else-if="unavailable" severity="info" :closable="false" data-test="unavailable">
                Processing nodes of their own are not available for this organization.
            </PrimeMessage>

            <template v-else>
                <p class="mb-3">
                    The photogrammetry tasks of the datasets of {{ name }} can run on these nodes, next to the nodes of this Hub. Everyone who can write to a dataset can pick them.
                </p>

                <div class="node-toolbar mb-3">
                    <Button label="Add node" icon="fa-solid fa-plus" severity="secondary" :disabled="anyBusy" data-test="add-node" @click="openAdd(null)" />
                    <Button v-if="importable.length" label="Import from another organization" icon="fa-solid fa-file-import" severity="secondary" :disabled="anyBusy"
                            data-test="import-node" @click="importOpen = true" />
                </div>

                <div v-if="presets.length" class="preset-cards mb-3" data-test="presets">
                    <div v-for="preset in presets" :key="preset.id" class="preset-card" data-test="preset-card">
                        <div>
                            <strong>{{ preset.title }}</strong>
                            <div class="text-muted">{{ hostOf(preset.url) }}</div>
                        </div>
                        <Button label="Add" icon="fa-solid fa-plus" size="small" :disabled="anyBusy" :aria-label="`Add ${preset.title}`" @click="openAdd(preset)" />
                    </div>
                </div>

                <p v-if="!nodes.length" class="text-muted" data-test="empty">This organization has no processing node of its own yet.</p>

                <ul v-else class="node-list" aria-label="Processing nodes">
                    <li v-for="node in nodes" :key="node.nodeId" class="node-item" data-test="node-item">
                        <div class="node-main">
                            <ProcessingNodeLine :title="node.title" :badge="providerLabel(node)" :host="node.displayHost" :state="stateOf(node)" :insecure="node.insecure === true" />
                            <small v-if="node.updatedBy" class="text-muted" data-test="node-changed">Last changed by {{ node.updatedBy }}{{ node.updatedAtUtc ? ` on ${formatDateTime(node.updatedAtUtc)}` : '' }}</small>
                            <PrimeMessage v-if="results[node.nodeId]" :severity="results[node.nodeId].severity" :closable="false" class="mt-1" role="status" data-test="test-result">
                                {{ results[node.nodeId].text }}
                            </PrimeMessage>
                        </div>
                        <div class="node-actions">
                            <Button label="Test" icon="fa-solid fa-heart-pulse" size="small" severity="secondary" :loading="busyIds.has(node.nodeId)"
                                    :disabled="anyBusy" :aria-label="`Test ${node.title}`" data-test="test-node" @click="testNode(node)" />
                            <Button label="Edit" icon="fa-solid fa-pencil" size="small" severity="secondary" :disabled="anyBusy"
                                    :aria-label="`Edit ${node.title}`" data-test="edit-node" @click="editing = node" />
                            <Button label="Remove" icon="fa-solid fa-trash" size="small" severity="danger" text :disabled="anyBusy"
                                    :aria-label="`Remove ${node.title}`" data-test="remove-node" @click="removing = node" />
                        </div>
                    </li>
                </ul>

                <!-- What the organization has without adding anything: nothing to do here, so grey and without actions -->
                <section v-if="serverRows.length" class="mt-4" aria-labelledby="server-nodes-title" data-test="server-nodes">
                    <h3 id="server-nodes-title" class="server-nodes-title">Nodes of this Hub</h3>
                    <p class="text-muted mb-2">This organization can already use these nodes: you do not have to add them to each organization.</p>
                    <ul class="node-list" aria-labelledby="server-nodes-title">
                        <li v-for="row in serverRows" :key="row.id" class="node-item server-node" data-test="server-node">
                            <div class="node-main">
                                <!-- The state of a shared node is the one of the user's own token, which is not the organization's business -->
                                <ProcessingNodeLine :title="row.title" :state="SERVER_NODE_STATE" />
                                <small v-if="row.source === 'shared'" data-test="server-node-token">Each user adds their own token for it in the photogrammetry window.</small>
                            </div>
                        </li>
                    </ul>
                </section>
            </template>
        </div>

        <ProcessingNodeEditDialog v-if="adding || editing" :org-slug="orgSlug" :node="editing" :preset="startPreset" :presets="presets"
                                  @saved="onSaved" @close="closeEdit" />
        <ImportNodeDialog v-if="importOpen" :org-slug="orgSlug" :org-name="name" @imported="onImported" @close="importOpen = false" />
        <ConfirmDialog v-if="removing"
                       title="Remove the node"
                       :message="`Remove <strong>${escapeHtml(removing.title)}</strong> from this organization? Tasks that already ran on it keep their label. A task that has not started on it fails.`"
                       confirm-text="Remove node" cancel-text="Cancel" confirm-button-class="danger" :busy="removeBusy" @close="onRemoveClose" />
    </Window>
</template>

<script setup>
/**
 * ProcessingNodesDialog - the processing nodes of an organization, for its administrators: the list with the state of
 * each node, Add (a custom node, or a preset such as WebODM Lightning, whose address is fixed), Edit, Test, Remove
 * (after a question) and Import from another organization. The nodes never show an address or a token: a node is its
 * title and its host; the Registry keeps the token and asks the node itself.
 *
 * Under them, in grey and without actions, the nodes the operator configured for the whole Hub, so that nobody adds to
 * an organization a node it already has.
 *
 * The dialog is offered when processing nodes of their own are enabled for the user; the Registry refuses the list
 * with a 403 for an organization they are off for, and the dialog says so instead of showing an empty list.
 *
 * Props:
 *   orgSlug - the organization
 *   orgName - its name (the slug when empty)
 *
 * Emits `unavailable` when the Registry refuses the list (the page stops offering the dialog for the organization), and `close`.
 */
import { computed, reactive, ref } from 'vue';
import Button from 'primevue/button';
import PrimeMessage from 'primevue/message';
import Window from '@/components/HubWindow.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import ProcessingNodeLine from './ProcessingNodeLine.vue';
import ProcessingNodeEditDialog from './ProcessingNodeEditDialog.vue';
import ImportNodeDialog from './ImportNodeDialog.vue';
import reg from '@/libs/api/sharedRegistry';
import { notify } from '@/libs/notify';
import { escapeHtml } from '@/libs/sanitize';
import { formatDateTime } from '@/libs/format';
import { isForbidden } from '@/libs/ddb/apiError';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { configuredState, nodeStateOf } from '@/libs/processingNodes/nodeState';
import { loadServerRows } from '@/libs/processingNodes/pickerRows';
import { refusalText, verificationResult } from '@/libs/processingNodes/nodeAnswers';
import { ORG_NODE_ACCEPTED } from '@/libs/processingNodes/nodeSentences';

const SERVER_NODE_STATE = configuredState();

const props = defineProps({
    orgSlug: { type: String, required: true },
    orgName: { type: String, default: '' }
});
const emit = defineEmits(['close', 'unavailable']);

const loading = ref(true);
const loadError = ref('');
const unavailable = ref(false);
const nodes = ref([]);
const presets = ref([]);
const importable = ref([]);
// The nodes of the operator's configuration, which every organization can use
const serverRows = ref([]);
// What the last Test of each node said, by node id
const results = reactive({});
const busyIds = reactive(new Set());
const removeBusy = ref(false);

// The edit dialog: `adding` (with the preset it starts from, if any) or `editing` a node
const adding = ref(false);
const startPreset = ref(null);
const editing = ref(null);
const importOpen = ref(false);
const removing = ref(null);

const name = computed(() => props.orgName || props.orgSlug);
const anyBusy = computed(() => busyIds.size > 0 || removeBusy.value);

const stateOf = node => nodeStateOf(node);
const providerLabel = node => (node.provider ? presets.value.find(p => p.id === node.provider)?.title ?? node.provider : '');
const hostOf = address => {
    try {
        return new URL(address).host;
    } catch {
        return address;
    }
};

/** The answer of a request the dialog can do without: its rows, or none. @param {Promise<any[]>} request */
async function listOrNone(request) {
    try {
        return (await request) || [];
    } catch {
        return [];
    }
}

async function load() {
    loading.value = true;
    loadError.value = '';
    unavailable.value = false;
    try {
        nodes.value = (await reg.processingNodes.list(props.orgSlug)) || [];
    } catch (e) {
        if (isForbidden(e)) {
            unavailable.value = true;
            emit('unavailable');
        } else {
            loadError.value = formMessageOf(e, 'The processing nodes did not load');
        }
        loading.value = false;
        return;
    }
    // The presets, the nodes that can be imported and the nodes of the Hub are extras: the list does not wait for their failure
    [presets.value, importable.value, serverRows.value] = await Promise.all([
        listOrNone(reg.processingNodes.presets()), listOrNone(reg.processingNodes.importable(props.orgSlug)), loadServerRows(reg)
    ]);
    loading.value = false;
}

function openAdd(chosen) {
    startPreset.value = chosen;
    editing.value = null;
    adding.value = true;
}

function closeEdit() {
    adding.value = false;
    editing.value = null;
    startPreset.value = null;
}

/** Says what the Registry found when it asked the node. @param {any} row */
function announce(row, verb) {
    if (row.verified) notify.success(`${row.title} ${verb} and verified`, { summary: 'Saved' });
    else notify.warn(row.lastVerifyError || `${row.title} ${verb}, but it could not be verified`, { summary: `${row.title} ${verb}` });
}

/** The row an add or an edit stored (null: the node is gone, read the list again). @param {any} row */
function onSaved(row) {
    const wasNew = adding.value;
    closeEdit();
    if (!row) {
        load();
        return;
    }
    delete results[row.nodeId];
    nodes.value = nodes.value.some(n => n.nodeId === row.nodeId)
        ? nodes.value.map(n => (n.nodeId === row.nodeId ? row : n))
        : [...nodes.value, row];
    announce(row, wasNew ? 'added' : 'saved');
}

/** @param {any} row */
function onImported(row) {
    importOpen.value = false;
    nodes.value = [...nodes.value, row];
    announce(row, 'imported');
}

async function testNode(node) {
    busyIds.add(node.nodeId);
    delete results[node.nodeId];
    try {
        const answer = await reg.processingNodes.test(props.orgSlug, node.nodeId);
        // The Registry stored the answer with the row: its version did not change
        nodes.value = nodes.value.map(n => (n.nodeId === node.nodeId ? { ...n, verified: answer.verified, lastVerifyError: answer.lastVerifyError } : n));
        results[node.nodeId] = verificationResult(answer, ORG_NODE_ACCEPTED);
    } catch (e) {
        results[node.nodeId] = { severity: 'error', text: refusalText(e, 'The node was not tested') };
    } finally {
        busyIds.delete(node.nodeId);
    }
}

async function onRemoveClose(action) {
    const node = removing.value;
    if (action !== 'confirm' || !node) {
        removing.value = null;
        return;
    }
    removeBusy.value = true;
    try {
        await reg.processingNodes.remove(props.orgSlug, node.nodeId);
        nodes.value = nodes.value.filter(n => n.nodeId !== node.nodeId);
        notify.success(`${node.title} was removed`, { summary: 'Removed' });
    } catch (e) {
        // A node that is already gone is what was asked for
        if (e?.status === 404) nodes.value = nodes.value.filter(n => n.nodeId !== node.nodeId);
        else notify.error(formMessageOf(e, 'The node was not removed'), { summary: 'Remove failed' });
    } finally {
        removeBusy.value = false;
        removing.value = null;
    }
}

load();
</script>

<style scoped>
.processing-nodes {
    min-height: 12rem;
}

.node-toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
}

.preset-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
    gap: 0.5rem;
}

.preset-card,
.node-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    border: 1px solid var(--ddb-border);
    border-radius: 6px;
    padding: 0.6rem 0.75rem;
}

.node-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
}

/* Grey, and readable: the secondary text colour on the subtle background, not an opacity */
.server-node {
    background: var(--ddb-bg-subtle);
    color: var(--ddb-text-secondary);
}

.server-nodes-title {
    margin: 0 0 0.25rem;
    font-size: inherit;
}

.node-main {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
    flex: 1 1 16rem;
}

.node-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
}
</style>
