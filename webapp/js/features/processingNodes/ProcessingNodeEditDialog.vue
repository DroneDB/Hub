<template>
    <Window id="processingNodeEditDialog" :title="isNew ? (preset ? `Add ${preset.title}` : 'Add a processing node') : `Edit ${node.title}`" modal size-class="dialog-xl"
            fixed-size :busy="busy" :confirm-label="isNew ? 'Add node' : 'Save'" :confirm-disabled="!canSave" @close="emit('close')" @confirm="save">
        <form class="node-form" novalidate @submit.prevent="save">
            <PrimeMessage v-if="formError" severity="error" role="alert" :closable="false" class="mb-3" data-test="form-error">
                {{ formError }}
                <div v-if="stale" class="mt-2"><Button size="small" severity="secondary" icon="fa-solid fa-rotate-right" label="Reload this node" :disabled="busy" data-test="reload-node" @click="reloadNode" /></div>
            </PrimeMessage>

            <div class="mb-3">
                <label for="node-title" class="d-block mb-1"><strong>Title</strong></label>
                <InputText id="node-title" v-model="title" class="w-100" maxlength="100" autocomplete="off" :invalid="!!errors.title"
                           :aria-invalid="errors.title ? 'true' : undefined" :aria-describedby="errors.title ? 'node-title-error' : undefined" />
                <FieldError id="node-title-error" :message="errors.title" />
                <small v-if="!errors.title" class="text-muted">What the people of the organization pick in the photogrammetry window.</small>
            </div>

            <div v-if="presets.length || (!isNew && currentProvider)" class="mb-3">
                <label id="node-provider-label" for="node-provider" class="d-block mb-1"><strong>Provider</strong></label>
                <Select v-model="provider" input-id="node-provider" aria-labelledby="node-provider-label" :options="providerOptions" option-label="label" option-value="value" class="w-100" :disabled="busy" />
            </div>

            <div class="mb-3">
                <label for="node-url" class="d-block mb-1"><strong>URL</strong></label>
                <template v-if="lockedPreset">
                    <InputText id="node-url" :model-value="lockedPreset.url" class="w-100" readonly data-test="locked-url" :invalid="!!urlError"
                               :aria-invalid="urlError ? 'true' : undefined" :aria-describedby="urlError ? 'node-url-error' : 'node-url-help'" />
                    <FieldError id="node-url-error" :message="urlError" />
                    <small v-if="!urlError" id="node-url-help" class="text-muted">The address of {{ lockedPreset.title }} is fixed.</small>
                </template>
                <template v-else>
                    <InputText id="node-url" v-model="url" class="w-100" type="url" inputmode="url" autocomplete="off" spellcheck="false"
                               :placeholder="isNew ? 'https://node.example.com' : `Leave empty to keep ${node.displayHost}`" :invalid="!!urlError"
                               :aria-invalid="urlError ? 'true' : undefined" :aria-describedby="urlError ? 'node-url-error' : 'node-url-help'" />
                    <FieldError id="node-url-error" :message="urlError" />
                    <small v-if="!urlError" id="node-url-help" class="text-muted">
                        <template v-if="isNew">The address of the NodeODX node, with its port if it is not the usual one.</template>
                        <template v-else>Now {{ node.displayHost }}. Type a new address to change it.</template>
                    </small>
                </template>
            </div>

            <div class="mb-3">
                <label for="node-token" class="d-block mb-1"><strong>Token</strong> <span class="text-muted">(optional)</span></label>
                <PasswordInput v-model="token" input-id="node-token" autocomplete="off" :error="errors.token" :disabled="busy || clearToken"
                               :placeholder="isNew ? 'Paste the token of the node' : 'Leave empty to keep the stored token'" />
                <small v-if="insecure" class="node-insecure mt-1" data-test="insecure-warning"><i class="fa-solid fa-lock-open" aria-hidden="true" /> {{ UNENCRYPTED_WARNING }}</small>
                <div v-if="!isNew && node.hasToken !== false" class="mt-2">
                    <Checkbox v-model="clearToken" binary input-id="node-clear-token" :disabled="busy" />
                    <label for="node-clear-token" class="ms-2">Remove the stored token</label>
                </div>
            </div>

            <!-- Who pays: the token is the organization's, and so are its credits -->
            <PrimeMessage severity="info" :closable="false" class="mb-3" data-test="org-disclosure">{{ ORG_NODE_DISCLOSURE }}</PrimeMessage>
            <p v-if="helpUrl" class="mb-3">
                <a :href="helpUrl" data-test="token-help-link" target="_blank" rel="noopener noreferrer">Where to get a token <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" /></a>
            </p>

            <p v-if="!isNew && node.updatedBy" class="text-muted mb-0" data-test="last-changed">Last changed by {{ node.updatedBy }}{{ changedAt ? ` on ${changedAt}` : '' }}.</p>
        </form>
    </Window>
</template>

<script setup>
/**
 * ProcessingNodeEditDialog - adds a processing node to an organization, or edits one of its nodes (an administrator).
 * The Registry asks the node with the token on every save that changes the address or the token, and stores what it
 * found: the dialog closes with the stored row, and the list shows its state.
 *
 * The address is checked here with the rules of the Registry (libs/processingNodes/nodeUrl) and Save waits for a valid
 * one; the Registry stays the control (whether it takes an http address is its to say: the form warns, the Registry
 * refuses under the address). A preset whose address is locked (WebODM Lightning) shows the address and
 * does not take another. The Registry never sends the address or the token of a stored node: an edit shows the host,
 * an empty URL field keeps the address, an empty token field keeps the token, and the checkbox removes it.
 * Only what changed is sent, with the version that was read: a 409 says the node changed meanwhile (Reload). Making
 * a preset node custom sends an empty provider, since a provider left out (or null) keeps the preset.
 *
 * Props:
 *   orgSlug  - the organization
 *   node     - the stored node to edit (null to add)
 *   preset   - the preset an added node starts from (null for a custom one)
 *   presets  - every preset the Registry offers (the provider can be changed to one)
 *
 * Emits `saved` with the row the Registry stored, and `close`.
 */
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import InputText from 'primevue/inputtext';
import PrimeMessage from 'primevue/message';
import Select from 'primevue/select';
import Window from '@/components/HubWindow.vue';
import FieldError from '@/components/FieldError.vue';
import PasswordInput from '@/components/PasswordInput.vue';
import reg from '@/libs/api/sharedRegistry';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { formatDateTime } from '@/libs/format';
import { nodeUrlProblem, isInsecureUrl } from '@/libs/processingNodes/nodeUrl';
import { placeRefusal } from '@/libs/processingNodes/nodeAnswers';
import { ORG_NODE_DISCLOSURE, UNENCRYPTED_WARNING } from '@/libs/processingNodes/nodeSentences';

const props = defineProps({
    orgSlug: { type: String, required: true },
    node: { type: Object, default: null },
    preset: { type: Object, default: null },
    presets: { type: /** @type {import('vue').PropType<import('@/libs/ddb/processingNodesApi').NodePreset[]>} */ (Array), default: () => [] }
});
const emit = defineEmits(['close', 'saved']);

// The fields the form shows a refusal under; the provider has none, its refusal is in the form
const FIELDS = ['title', 'url', 'token'];
const isNew = computed(() => !props.node);

// The node as it was read: a reload replaces it, and the version is the one a save sends
const current = ref(props.node);
const title = ref(props.node?.title ?? props.preset?.title ?? '');
const provider = ref(props.node ? props.node.provider ?? null : props.preset?.id ?? null);
const url = ref('');
const token = ref('');
const clearToken = ref(false);
const saving = ref(false);
const reloading = ref(false);
const busy = computed(() => saving.value || reloading.value);
const errors = ref(/** @type {Record<string, string>} */ ({}));
const formError = ref('');
const stale = ref(false);

const currentProvider = computed(() => current.value?.provider ?? null);
const presetOf = id => props.presets.find(p => p.id === id) ?? (props.preset?.id === id ? props.preset : null);
// The preset whose address the form shows locked: the one the provider names
const lockedPreset = computed(() => {
    const found = provider.value ? presetOf(provider.value) : null;
    return found?.lockUrl ? found : null;
});
const providerOptions = computed(() => {
    const options = [{ label: 'Custom node', value: null }, ...props.presets.map(p => ({ label: p.title, value: p.id }))];
    // A node saved with a preset that the server no longer offers keeps its provider
    if (currentProvider.value && !options.some(o => o.value === currentProvider.value)) options.push({ label: currentProvider.value, value: currentProvider.value });
    return options;
});

// The address is needed to add a custom node; an edit that leaves it empty keeps it
const urlRequired = computed(() => isNew.value && !lockedPreset.value);
const urlProblem = computed(() => {
    if (lockedPreset.value || !url.value.trim()) return null;
    return nodeUrlProblem(url.value);
});
const urlError = computed(() => errors.value.url || urlProblem.value || '');
const titleBlank = computed(() => !title.value.trim());
const canSave = computed(() => !busy.value && !titleBlank.value && !urlProblem.value && !(urlRequired.value && !url.value.trim()) && (isNew.value || changes() !== null));

// http: typed now, or the stored address of an edit that keeps it
const insecure = computed(() => {
    if (lockedPreset.value) return false;
    return url.value.trim() ? isInsecureUrl(url.value) : !isNew.value && current.value?.insecure === true;
});
// Where a token is made: the page of the provider the node is on
const helpUrl = computed(() => (provider.value ? presetOf(provider.value)?.tokenHelpUrl : null) || '');
const changedAt = computed(() => formatDateTime(current.value?.updatedAtUtc));

/** An edit answers what the Registry said about the old text of the field. @param {string} field */
function clearError(field) {
    if (!errors.value[field]) return;
    const rest = { ...errors.value };
    delete rest[field];
    errors.value = rest;
}
watch(title, () => clearError('title'));
watch(url, () => clearError('url'));
// Another provider is another address: the refusal of the one before does not hold for it
watch(provider, () => clearError('url'));
watch(token, () => clearError('token'));

/**
 * What an edit sends besides the version: only what changed, so that an edit that changes neither the address nor the
 * token does not ask the node again. Null when nothing changed.
 */
function changes() {
    const node = current.value;
    const body = {};
    if (title.value.trim() !== node.title) body.title = title.value.trim();
    // The Registry reads an empty provider as "make it custom", and null as "keep the preset"
    if (provider.value !== (node.provider ?? null)) body.provider = provider.value ?? '';
    if (url.value.trim() && !lockedPreset.value) body.url = url.value.trim();
    if (clearToken.value) body.token = null;
    else if (token.value.trim()) body.token = token.value.trim();
    return Object.keys(body).length ? body : null;
}

/** The body of an add. */
function newNode() {
    const body = { title: title.value.trim() };
    if (provider.value) body.provider = provider.value;
    if (!lockedPreset.value) body.url = url.value.trim();
    if (token.value.trim()) body.token = token.value.trim();
    return body;
}

async function save() {
    if (!canSave.value) return;
    saving.value = true;
    formError.value = '';
    stale.value = false;
    errors.value = {};
    try {
        const saved = isNew.value
            ? await reg.processingNodes.create(props.orgSlug, newNode())
            : await reg.processingNodes.update(props.orgSlug, current.value.nodeId, { version: current.value.version, ...changes() });
        token.value = '';
        emit('saved', saved);
    } catch (e) {
        showRefusal(e);
    } finally {
        saving.value = false;
    }
}

/**
 * The refusal at its field when the Registry names one the form shows, else in the form; a 409 that names no field on
 * an edit offers to read the node again. @param {any} e
 */
function showRefusal(e) {
    const { fields, form } = placeRefusal(e, FIELDS, 'The node was not saved');
    errors.value = fields;
    formError.value = form;
    stale.value = e?.status === 409 && !isNew.value && !Object.keys(fields).length;
}

/** Reads the node again (someone else changed it): the form shows their version, and what was typed is dropped. */
async function reloadNode() {
    reloading.value = true;
    try {
        const fresh = (await reg.processingNodes.list(props.orgSlug)).find(n => n.nodeId === current.value.nodeId);
        if (!fresh) {
            emit('saved', null);
            return;
        }
        current.value = fresh;
        title.value = fresh.title;
        provider.value = fresh.provider ?? null;
        url.value = '';
        token.value = '';
        clearToken.value = false;
        errors.value = {};
        formError.value = '';
        stale.value = false;
    } catch (e) {
        formError.value = formMessageOf(e, 'The node could not be read again');
    } finally {
        reloading.value = false;
    }
}
</script>

<style scoped>
.node-insecure {
    display: inline-block;
    padding: 0 0.4rem;
    border-radius: 4px;
    background: var(--ddb-warning-bg);
    color: var(--ddb-warning-text);
}
</style>
