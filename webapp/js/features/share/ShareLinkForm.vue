<template>
    <Window id="shareLinkForm" :title="title" modal size-class="dialog-lg" fixed-size :busy="busy" @close="emit('close')" @confirm="confirm">
        <div v-if="created" class="share-link-result" data-testid="share-link-result">
            <MessageBox severity="success">{{ link ? 'The link is changed.' : 'The link is ready.' }}</MessageBox>
            <div>
                <div class="field-label">Address</div>
                <ShareUrlRow :value="created.address" label="Address of the link" :copy-icon="copyIcon(addressCopy)" @copy="addressCopy.copy(created.address)" />
            </div>
            <div v-if="created.password">
                <div class="field-label">Password</div>
                <ShareUrlRow :value="created.password" label="Password of the link" :copy-icon="copyIcon(passwordCopy)"
                             @copy="passwordCopy.copy(created.password)" />
                <small class="hint">The Hub cannot show this password again.</small>
            </div>
            <p v-if="!link" class="m-0">To see what your client sees, open the link in a private window.</p>
        </div>

        <form v-else ref="form" class="share-link-form" novalidate @submit.prevent="save">
            <MessageBox v-if="formError" severity="error" role="alert" data-testid="share-link-error">
                {{ formError }}
                <div v-if="stale" class="mt-2">
                    <Button severity="secondary" size="small" icon="fa-solid fa-rotate-right" label="Reload" data-testid="share-link-reload"
                            :disabled="busy" @click="reload" />
                </div>
            </MessageBox>

            <p class="m-0" data-testid="share-link-scope">{{ scopeText }}</p>

            <div>
                <label :for="`${id}-name`" class="field-label">Name <span class="optional">(optional)</span></label>
                <InputText :id="`${id}-name`" v-model="values.name" fluid :maxlength="NAME_MAX_LENGTH" autocomplete="off" :disabled="busy"
                           :invalid="!!errors.name" :aria-invalid="errors.name ? 'true' : undefined"
                           :aria-describedby="errors.name ? `${id}-name-error` : `${id}-name-hint`" />
                <FieldError :id="`${id}-name-error`" :message="errors.name" />
                <small :id="`${id}-name-hint`" class="hint">Only the editors of the dataset see it: the client's name, for example.</small>
            </div>

            <div>
                <label :for="`${id}-password`" class="field-label">{{ stored?.hasPassword ? 'New password' : 'Password' }} <span class="optional">(optional)</span></label>
                <PasswordInput v-model="values.password" v-model:shown="passwordShown" :input-id="`${id}-password`" autocomplete="new-password"
                               :placeholder="stored?.hasPassword ? 'Leave empty to keep the password' : ''" :error="errors.password"
                               :describedby="errors.password ? '' : `${id}-password-hint`" :disabled="busy || values.removePassword" />
                <small v-if="!errors.password" :id="`${id}-password-hint`" class="hint">{{ PASSWORD_MIN_LENGTH }} to {{ PASSWORD_MAX_LENGTH }} characters.</small>
                <div class="field-tools">
                    <Button severity="secondary" size="small" icon="fa-solid fa-wand-magic-sparkles" label="Generate" data-testid="share-link-generate"
                            :disabled="busy || values.removePassword" @click="generate" />
                    <Button v-if="values.password" severity="secondary" size="small" :icon="copyIcon(passwordCopy)" label="Copy password"
                            :disabled="busy" @click="passwordCopy.copy(values.password)" />
                </div>
                <div v-if="stored?.hasPassword" class="check">
                    <Checkbox v-model="values.removePassword" binary :input-id="`${id}-remove-password`" :disabled="busy" />
                    <label :for="`${id}-remove-password`">Remove the password</label>
                </div>
            </div>

            <div>
                <label :for="`${id}-end`" class="field-label">End date <span class="optional">(optional)</span></label>
                <div class="field-tools">
                    <InputText :id="`${id}-end`" ref="endField" v-model="values.endDate" type="date" :min="today" :disabled="busy"
                               :invalid="!!errors.expiresAt" :aria-invalid="errors.expiresAt ? 'true' : undefined"
                               :aria-describedby="errors.expiresAt ? `${id}-end-error ${id}-end-hint` : `${id}-end-hint`" />
                    <Button v-if="values.endDate" severity="secondary" text size="small" icon="fa-solid fa-xmark" label="No end date" :disabled="busy"
                            @click="values.endDate = ''" />
                </div>
                <FieldError :id="`${id}-end-error`" :message="errors.expiresAt" />
                <small :id="`${id}-end-hint`" class="hint">
                    The link ends at the end of this day, in the time zone {{ timeZone }}.
                    <template v-if="stored?.expiresAt">{{ stored.state === 'ended' ? 'It ended on' : 'It now ends on' }} {{ formatDateTime(stored.expiresAt) }}.</template>
                </small>
            </div>

            <div>
                <div class="check">
                    <Checkbox v-model="values.hideDownloads" binary :input-id="`${id}-hide`" :disabled="busy"
                              :pt="{ input: { 'aria-describedby': `${id}-hide-hint` } }" />
                    <label :for="`${id}-hide`">Hide download buttons</label>
                </div>
                <small :id="`${id}-hide-hint`" class="hint">
                    The Hub shows no download buttons to your client. This does not block the files: a browser can still save some
                    of them, such as a PDF, and someone with technical skills can save all of them.
                </small>
            </div>
        </form>

        <template #footer>
            <Button v-if="created" label="Done" data-confirm @click="emit('close')" />
            <template v-else>
                <Button label="Cancel" severity="secondary" data-cancel :disabled="busy" @click="emit('close')" />
                <Button :label="link ? 'Save' : 'Create link'" data-confirm :disabled="busy" :loading="saving" @click="save" />
            </template>
        </template>
    </Window>
</template>

<script setup>
/**
 * ShareLinkForm - creates a share link of a dataset, or changes one. A refusal of the Registry stays in the form, at its
 * field when it names one, and what was typed stays. A link that somebody else changed meanwhile is read again with
 * Reload, which drops what was typed.
 *
 * After a new link, and after a new password, the window shows the address and the password to send, each with its copy
 * button: the Registry keeps no password that can be read, so this is the only time.
 *
 * Emits `close`.
 */
import { computed, nextTick, reactive, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import InputText from 'primevue/inputtext';
import Window from '@/components/HubWindow.vue';
import FieldError from '@/components/FieldError.vue';
import MessageBox from '@/components/MessageBox.vue';
import PasswordInput from '@/components/PasswordInput.vue';
import ShareUrlRow from '@/features/dataset/ShareUrlRow.vue';
import { LINK_NOT_COPIED_TEXT, useCopyText } from '@/composables/useCopyText';
import { useNotify } from '@/composables/useNotify';
import { formatDateTime } from '@/libs/format';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import {
    NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, createRequest, linkProblems, linkValues, localDateOf, localTimeZone, newLinkPassword,
    updateRequest
} from '@/libs/shareLinks/linkForm';
import { shareAddressOf } from '@/libs/shareLinks/shareItems';

defineOptions({ name: 'ShareLinkForm' });

const props = defineProps({
    /** The ddb dataset */
    dataset: { type: Object, required: true },
    /** What the form was opened for (libs/shareLinks/shareItems); null: the dataset */
    item: { type: /** @type {import('vue').PropType<import('@/libs/shareLinks/shareItems').ShareItem | null>} */ (Object), default: null },
    /** The link to change; null to create one */
    link: { type: /** @type {import('vue').PropType<import('@/libs/shareLinks/linkForm').ShareLink | null>} */ (Object), default: null }
});
const emit = defineEmits(['close']);

// The fields the form shows a refusal under
const FIELDS = ['name', 'password', 'expiresAt'];

const id = useId();
const notify = useNotify();
const timeZone = localTimeZone();
const today = localDateOf(new Date().toISOString());
const formElement = useTemplateRef('form');
const endField = useTemplateRef('endField');

// The link as it was read: Reload replaces it, and its version is the one a save sends
const stored = shallowRef(props.link);
const values = reactive(linkValues(props.link));
const passwordShown = ref(false);
const errors = ref(/** @type {Record<string, string>} */ ({}));
const formError = ref('');
const stale = ref(false);
const saving = ref(false);
const reloading = ref(false);
const busy = computed(() => saving.value || reloading.value);
/** What the window shows once there is something to send: the address and the new password */
const created = shallowRef(/** @type {{ address: string, password: string } | null} */ (null));

const addressCopy = useCopyText({ onFailure: () => notify.error(LINK_NOT_COPIED_TEXT) });
const passwordCopy = useCopyText({ onFailure: () => notify.error('The password could not be copied') });
const copyIcon = ({ copied }) => (copied.value ? 'fa-solid fa-check' : 'fa-regular fa-copy');

const title = computed(() => (props.link ? 'Change share link' : 'Create a share link'));
const scopeText = computed(() => (props.item
    ? `This link opens the whole dataset, not only this ${props.item.kind}.`
    : 'This link opens the whole dataset.'));

/** An edit answers what was said about the old value of the field. @param {string} field */
function clearError(field) {
    if (!errors.value[field]) return;
    const rest = { ...errors.value };
    delete rest[field];
    errors.value = rest;
}
watch(() => values.name, () => clearError('name'));
watch(() => values.password, () => clearError('password'));
watch(() => values.endDate, () => clearError('expiresAt'));
watch(() => values.removePassword, remove => { if (remove) values.password = ''; });

function generate() {
    values.password = newLinkPassword();
    passwordShown.value = true;
}

/** What is wrong with the fields before anything is sent. A date half typed reads as none, which would remove the end date. */
function problemsOf() {
    const problems = linkProblems(values, stored.value);
    if (/** @type {any} */ (endField.value)?.$el?.validity?.badInput) problems.expiresAt = 'Enter a full date';
    return problems;
}

async function focusFirstInvalid() {
    await nextTick();
    /** @type {HTMLElement | null} */ (formElement.value?.querySelector('[aria-invalid="true"]') ?? null)?.focus();
}

async function save() {
    if (busy.value) return;
    formError.value = '';
    stale.value = false;
    errors.value = problemsOf();
    if (Object.keys(errors.value).length) {
        await focusFirstInvalid();
        return;
    }
    saving.value = true;
    try {
        const password = values.password;
        const saved = stored.value
            ? await props.dataset.updateShareLink(stored.value.id, updateRequest(values, stored.value))
            : await props.dataset.createShareLink(createRequest(values));
        if (props.link && !password) {
            notify.success('Share link saved');
            emit('close');
            return;
        }
        created.value = { address: shareAddressOf(saved.token, props.item, props.dataset), password };
    } catch (/** @type {any} */ e) {
        const fields = fieldErrorsOf(e, {}, FIELDS);
        errors.value = fields;
        // On a change the Registry answers 409 for an old version only
        stale.value = !!props.link && e?.status === 409;
        if (!Object.keys(fields).length) formError.value = formMessageOf(e, props.link ? 'The link was not saved' : 'The link was not created');
        saving.value = false;
        await focusFirstInvalid();
    } finally {
        saving.value = false;
    }
}

/** Reads the link again: the form shows the stored values, and what was typed is dropped. */
async function reload() {
    reloading.value = true;
    try {
        const fresh = (await props.dataset.getShareLinks()).find(l => l.id === stored.value?.id);
        stale.value = false;
        if (!fresh) {
            formError.value = 'This link was deleted.';
            return;
        }
        stored.value = fresh;
        Object.assign(values, linkValues(fresh));
        passwordShown.value = false;
        errors.value = {};
        formError.value = '';
    } catch (e) {
        formError.value = formMessageOf(e, 'The link could not be read again');
    } finally {
        reloading.value = false;
    }
}

/** Enter. */
function confirm() {
    if (created.value) emit('close');
    else save();
}
</script>

<style scoped>
.share-link-form,
.share-link-result {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.field-label {
    display: block;
    margin-bottom: var(--ddb-spacing-xs);
    font-weight: 600;
}

.optional {
    color: var(--ddb-text-secondary);
    font-weight: normal;
}

.hint {
    display: block;
    margin-top: var(--ddb-spacing-xs);
    color: var(--ddb-text-secondary);
}

.field-tools,
.check {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.field-tools:not(:empty),
.check {
    margin-top: var(--ddb-spacing-xs);
}
</style>
