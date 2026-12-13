<template>
    <Window id="personalNodeTokenDialog" :title="`Your token for ${node.title}`" modal size-class="dialog-xl" fixed-size :busy="busy"
            @close="emit('close')" @confirm="save">
        <div class="personal-token">
            <p class="mb-2" data-test="token-disclosure">{{ PERSONAL_TOKEN_DISCLOSURE }}</p>
            <p v-if="node.tokenHelpUrl" class="mb-3">
                <a :href="node.tokenHelpUrl" target="_blank" rel="noopener noreferrer" data-test="token-help-link">Where to get a token <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" /></a>
            </p>

            <ProcessingNodeLine :title="node.title" :badge="node.badge" :state="state" class="mb-3" />

            <PrimeMessage v-if="result" :severity="result.severity" :closable="false" class="mb-3" role="status" data-test="token-result">{{ result.text }}</PrimeMessage>

            <label for="personal-node-token" class="d-block mb-1"><strong>{{ hasToken ? 'Replace your token' : 'Your token' }}</strong></label>
            <PasswordInput v-model="token" input-id="personal-node-token" autocomplete="off" :error="error" :disabled="busy" placeholder="Paste your token" />
            <small v-if="hasToken && !error" class="text-muted d-block mt-1">The stored token is never shown. Paste a new one to replace it.</small>
        </div>

        <template #footer>
            <Button v-if="hasToken" label="Remove token" severity="danger" text icon="fa-solid fa-trash" :disabled="busy" data-test="token-remove" @click="removeToken" />
            <Button v-if="hasToken" label="Test again" severity="secondary" icon="fa-solid fa-heart-pulse" :disabled="busy" data-test="token-test" @click="testToken" />
            <Button label="Close" severity="secondary" data-cancel :disabled="busy" @click="emit('close')" />
            <Button label="Save token" data-confirm :disabled="busy || !token.trim()" :loading="saving" @click="save" />
        </template>
    </Window>
</template>

<script setup>
/**
 * PersonalTokenDialog - the token of the signed-in user for a processing node the operator shares between users. The
 * token is the user's own: their jobs on the node run with it and use their own credits, which the dialog says. The
 * Registry asks the node with the token before it keeps it, and answers with the state (verified, not verified, token
 * rejected); a token it cannot use as a node's is refused and nothing is stored. The field is blank every time (the
 * stored token is never sent back), the token lives in this field until it is saved and nowhere else.
 *
 * Props:
 *   node - the picker row of the node: id, title, badge, state, tokenHelpUrl (the page of the provider where a token is made)
 *
 * Emits `changed` when the Registry stored, removed or tested the token (the rows say what it did), and `close`.
 */
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import PrimeMessage from 'primevue/message';
import Window from '@/components/HubWindow.vue';
import PasswordInput from '@/components/PasswordInput.vue';
import ProcessingNodeLine from './ProcessingNodeLine.vue';
import reg from '@/libs/api/sharedRegistry';
import { notify } from '@/libs/notify';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { nodeStateOf, NODE_STATE } from '@/libs/processingNodes/nodeState';
import { placeRefusal, refusalText, verificationResult } from '@/libs/processingNodes/nodeAnswers';
import { PERSONAL_TOKEN_ACCEPTED, PERSONAL_TOKEN_DISCLOSURE } from '@/libs/processingNodes/nodeSentences';

const props = defineProps({
    node: { type: Object, required: true }
});
const emit = defineEmits(['close', 'changed']);

const token = ref('');
const saving = ref(false);
const acting = ref(false);
const busy = computed(() => saving.value || acting.value);
// The refusal, under the field
const error = ref('');
// What the last request said, as a message
const result = ref(null);
// What the Registry last said of the stored token; the row the dialog opened with until then
const stored = ref(null);

const state = computed(() => (stored.value
    ? nodeStateOf({ needsToken: !stored.value.hasToken, verified: stored.value.verified, lastVerifyError: stored.value.lastVerifyError, title: props.node.title })
    : props.node.state));
const hasToken = computed(() => state.value.kind !== NODE_STATE.NEEDS_TOKEN);

/** What a state says of the token after a save or a test. @param {{ verified: boolean, lastVerifyError?: string | null }} answer */
const describe = answer => verificationResult(answer, PERSONAL_TOKEN_ACCEPTED);

async function save() {
    const value = token.value.trim();
    if (!value || busy.value) return;
    saving.value = true;
    error.value = '';
    result.value = null;
    try {
        stored.value = await reg.processingNodes.saveCredential(props.node.id, value);
        token.value = '';
        result.value = describe(stored.value);
        emit('changed');
    } catch (e) {
        // The one field of the dialog takes the refusal of the token and anything else the Registry says
        const { fields, form } = placeRefusal(e, ['token'], 'The token was not saved');
        error.value = [fields.token, form].filter(Boolean).join(' ');
    } finally {
        saving.value = false;
    }
}

async function testToken() {
    acting.value = true;
    error.value = '';
    result.value = null;
    try {
        const answer = await reg.processingNodes.testCredential(props.node.id);
        stored.value = { ...(stored.value ?? { hasToken: true }), verified: answer.verified, lastVerifyError: answer.lastVerifyError };
        result.value = describe(answer);
        emit('changed');
    } catch (e) {
        result.value = { severity: 'error', text: refusalText(e, 'The token was not tested') };
    } finally {
        acting.value = false;
    }
}

async function removeToken() {
    acting.value = true;
    error.value = '';
    result.value = null;
    try {
        await reg.processingNodes.removeCredential(props.node.id);
        stored.value = { hasToken: false, verified: false, lastVerifyError: null };
        token.value = '';
        notify.success('Your token was removed', { summary: 'Saved' });
        emit('changed');
    } catch (e) {
        result.value = { severity: 'error', text: formMessageOf(e, 'The token was not removed') };
    } finally {
        acting.value = false;
    }
}
</script>

<style scoped>
.personal-token {
    min-height: 8rem;
}
</style>
