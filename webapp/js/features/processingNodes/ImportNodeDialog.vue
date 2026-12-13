<template>
    <Window id="importProcessingNodeDialog" title="Import a processing node" modal size-class="dialog-xl" fixed-size :busy="importing"
            confirm-label="Import node" :confirm-disabled="!canImport" @close="emit('close')" @confirm="importNode">
        <div class="import-node">
            <div v-if="loading" class="ui active centered inline loader" role="status" aria-label="Loading the nodes you can import" />

            <PrimeMessage v-else-if="loadError" severity="error" role="alert" :closable="false">
                {{ loadError }}
                <div class="mt-2"><Button severity="secondary" size="small" label="Retry" icon="fa-solid fa-rotate-right" @click="load" /></div>
            </PrimeMessage>

            <p v-else-if="!sources.length" class="text-muted mb-0" data-test="nothing-to-import">None of your other organizations has a node you can import.</p>

            <form v-else novalidate @submit.prevent="importNode">
                <PrimeMessage v-if="formError" severity="error" role="alert" :closable="false" class="mb-3" data-test="form-error">{{ formError }}</PrimeMessage>

                <div class="mb-3">
                    <label id="import-source-org-label" for="import-source-org" class="d-block mb-1"><strong>Organization to copy from</strong></label>
                    <Select v-model="sourceSlug" input-id="import-source-org" aria-labelledby="import-source-org-label" :options="sources" option-label="orgName" option-value="orgSlug" class="w-100" :disabled="importing" />
                </div>

                <div class="mb-3">
                    <label id="import-source-node-label" for="import-source-node" class="d-block mb-1"><strong>Node</strong></label>
                    <Select v-model="nodeId" input-id="import-source-node" aria-labelledby="import-source-node-label" :options="nodeChoices" option-label="title" option-value="nodeId" class="w-100" :disabled="importing">
                        <template #option="{ option }">
                            <ProcessingNodeLine :title="option.title" :host="option.displayHost" :state="option.state" :insecure="option.insecure === true" :show-reason="false" />
                        </template>
                    </Select>
                </div>

                <div class="mb-3">
                    <label for="import-title" class="d-block mb-1"><strong>Title in {{ targetName }}</strong></label>
                    <InputText id="import-title" v-model="title" class="w-100" maxlength="100" autocomplete="off" :invalid="!!titleError"
                               :aria-invalid="titleError ? 'true' : undefined" :aria-describedby="titleError ? 'import-title-error' : undefined" :disabled="importing" />
                    <FieldError id="import-title-error" :message="titleError" />
                </div>

                <!-- The copy keeps the token of the source: the people of this organization use its account -->
                <PrimeMessage severity="info" :closable="false" class="mb-0" data-test="import-disclosure">{{ disclosure }}</PrimeMessage>
            </form>
        </div>
    </Window>
</template>

<script setup>
/**
 * ImportNodeDialog - copies a processing node of another organization into this one (an administrator of both). The
 * copy has the address and the token of the source, which the Registry copies itself: the Hub never has the token. It
 * is a node of its own from then on: changing or removing either never changes the other. The title starts as the
 * source's and can be edited (a title is unique in an organization: the Registry says when it is taken, under the
 * title). A refusal of what the copy takes from the source (its address, its provider) has no field here: it is said
 * in the form.
 *
 * Props:
 *   orgSlug - the organization that receives the node
 *   orgName - its name, for the sentence that says who can use the token
 *
 * Emits `imported` with the row the Registry stored, and `close`.
 */
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import PrimeMessage from 'primevue/message';
import Select from 'primevue/select';
import Window from '@/components/HubWindow.vue';
import FieldError from '@/components/FieldError.vue';
import ProcessingNodeLine from './ProcessingNodeLine.vue';
import reg from '@/libs/api/sharedRegistry';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { nodeStateOf } from '@/libs/processingNodes/nodeState';
import { placeRefusal } from '@/libs/processingNodes/nodeAnswers';
import { importDisclosure } from '@/libs/processingNodes/nodeSentences';

const props = defineProps({
    orgSlug: { type: String, required: true },
    orgName: { type: String, default: '' }
});
const emit = defineEmits(['close', 'imported']);

const loading = ref(true);
const loadError = ref('');
const sources = ref([]);
const sourceSlug = ref('');
const nodeId = ref('');
const title = ref('');
const importing = ref(false);
const titleError = ref('');
const formError = ref('');

const targetName = computed(() => props.orgName || props.orgSlug);
const source = computed(() => sources.value.find(s => s.orgSlug === sourceSlug.value) ?? null);
const nodeChoices = computed(() => (source.value?.nodes ?? []).map(n => ({ ...n, state: nodeStateOf(n) })));
const chosen = computed(() => nodeChoices.value.find(n => n.nodeId === nodeId.value) ?? null);
const disclosure = computed(() => importDisclosure(targetName.value, source.value?.orgName || sourceSlug.value));
const canImport = computed(() => !loading.value && !importing.value && !!chosen.value && !!title.value.trim());

// The first node of the organization, and its title as the title of the copy
watch(sourceSlug, () => {
    nodeId.value = source.value?.nodes?.[0]?.nodeId ?? '';
});
watch(chosen, node => {
    title.value = node?.title ?? '';
    titleError.value = '';
});
watch(title, () => {
    titleError.value = '';
});

async function load() {
    loading.value = true;
    loadError.value = '';
    try {
        sources.value = (await reg.processingNodes.importable(props.orgSlug)) || [];
        sourceSlug.value = sources.value[0]?.orgSlug ?? '';
    } catch (e) {
        loadError.value = formMessageOf(e, 'The nodes you can import did not load');
    } finally {
        loading.value = false;
    }
}

async function importNode() {
    if (!canImport.value) return;
    importing.value = true;
    formError.value = '';
    titleError.value = '';
    try {
        const row = await reg.processingNodes.importNode(props.orgSlug, { sourceOrgSlug: sourceSlug.value, sourceNodeId: nodeId.value, title: title.value.trim() });
        emit('imported', row);
    } catch (e) {
        const { fields, form } = placeRefusal(e, ['title'], 'The node was not imported');
        titleError.value = fields.title ?? '';
        formError.value = form;
    } finally {
        importing.value = false;
    }
}

load();
</script>
