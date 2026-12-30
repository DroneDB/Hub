<template>
    <Window id="inviteDialog" title="Invite" modal size-class="dialog-lg" fixed-size :busy="busy"
            :confirm-label="results ? '' : 'Send invitations'" :close-button="!!results" :cancel-label="results ? 'Done' : 'Cancel'"
            @confirm="results ? null : submitForm()" @close="$emit('close')">
        <!-- What the request did, for each address -->
        <div v-if="results" role="status">
            <ul class="invite-results">
                <li v-for="group in results" :key="group.email">
                    <strong>{{ group.email }}</strong>
                    <ul>
                        <li v-for="line in group.lines" :key="line.organization">
                            {{ organizationName(line.organization) }}: {{ RESULT_TEXT[line.result] ?? line.result }}
                        </li>
                    </ul>
                    <InvitationLink v-if="group.acceptUrl" :email="group.email" :link="group.acceptUrl" />
                    <p v-else-if="group.invited && group.sent" class="invite-sent">E-mail sent.</p>
                    <MessageBox v-else-if="group.invited" severity="warn">The e-mail was not sent. Use Send again later.</MessageBox>
                </li>
            </ul>
            <p v-if="results.some(group => group.acceptUrl)">This server sends no e-mail. Send each link yourself: it is shown only now.</p>
        </div>

        <Form v-else ref="formRef" :resolver="resolver" :initial-values="initialValues" aria-label="Invite" @submit="submit(invite, $event)">
            <template #default="$form">
                <MessageBox v-if="formError" severity="error" role="alert" class="mb-3 form-error">{{ formError }}</MessageBox>

                <div class="mb-3">
                    <label for="invite-emails" class="d-block mb-1 fw-semibold">E-mail addresses</label>
                    <Textarea id="invite-emails" name="emails" rows="3" class="w-100" autocomplete="off" spellcheck="false" autocapitalize="none"
                              :readonly="busy" :invalid="!!errorOf($form, 'emails')"
                              :aria-invalid="errorOf($form, 'emails') ? 'true' : undefined"
                              :aria-describedby="errorOf($form, 'emails') ? 'invite-emails-error invite-emails-help' : 'invite-emails-help'" />
                    <small id="invite-emails-help" class="field-help">Separate several addresses with commas, spaces or new lines.</small>
                    <FieldError id="invite-emails-error" :message="errorOf($form, 'emails')" />
                </div>

                <fieldset v-if="!fixedOrganization" class="invite-organizations mb-3"
                          :aria-describedby="errorOf($form, 'organizations') ? 'invite-organizations-error' : undefined">
                    <legend class="fw-semibold">Organizations</legend>
                    <CheckboxGroup name="organizations" class="invite-organization-list">
                        <div v-for="org in organizations" :key="org.slug" class="invite-organization">
                            <Checkbox :input-id="`invite-org-${org.slug}`" :value="org.slug" />
                            <label :for="`invite-org-${org.slug}`">{{ org.name || org.slug }}</label>
                        </div>
                    </CheckboxGroup>
                    <FieldError id="invite-organizations-error" :message="errorOf($form, 'organizations')" />
                </fieldset>

                <div class="mb-1">
                    <label id="invite-level-label" for="invite-level" class="d-block mb-1 fw-semibold">Permissions</label>
                    <Select name="permissions" input-id="invite-level" aria-labelledby="invite-level-label" class="w-100"
                            :options="optionsFor($form.emails?.value)" option-label="label" option-value="value" option-disabled="disabled" />
                    <FieldError id="invite-level-error" :message="errorOf($form, 'permissions')" />
                </div>
                <p v-if="fullPlacesText(currentLimits)" class="invite-full">
                    {{ fullPlacesText(currentLimits) }} <PlansLink />
                </p>
            </template>
        </Form>
    </Window>
</template>

<script setup>
/**
 * InviteDialog - invites addresses to organizations with one level, and then says what happened for each address: that
 * its e-mail went out, or, on a server without e-mail, its link.
 */
import { computed, ref } from 'vue';
import Form from '@primevue/forms/form';
import Textarea from 'primevue/textarea';
import Select from 'primevue/select';
import Checkbox from 'primevue/checkbox';
import CheckboxGroup from 'primevue/checkboxgroup';
import Window from '@/components/HubWindow.vue';
import MessageBox from '@/components/MessageBox.vue';
import FieldError from '@/components/FieldError.vue';
import PlansLink from '@/components/PlansLink.vue';
import InvitationLink from './InvitationLink.vue';
import reg from '@/libs/api/sharedRegistry';
import { useHubForm } from '@/composables/useHubForm';
import { createResolver } from '@/libs/forms/resolver';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { DEFAULT_PERMISSION_LEVEL } from '@/libs/datasetPermissions';
import { fullPlacesText, levelOptions } from '@/libs/team/limits';
import { levelOfAddress } from '@/libs/team/people';
import { addressesProblem, resultsByAddress, splitAddresses, RESULT_TEXT } from '@/libs/team/invitations';

defineOptions({ name: 'InviteDialog' });

const props = defineProps({
    /** `{ slug, name }` of the organizations one may invite to */
    organizations: { type: /** @type {import('vue').PropType<{ slug: string, name?: string }[]>} */ (Array), required: true },
    /** The only organization of the invitation, when the window is that of one organization */
    fixedOrganization: { type: String, default: '' },
    limits: { type: /** @type {import('vue').PropType<import('@/libs/team/limits').Limits>} */ (Object), default: null },
    /** The persons of the account (libs/team/people.js): a person who has a place already needs no new one */
    people: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Person[]>} */ (Array), default: () => [] }
});
// invited: the lists behind the window are out of date
const emit = defineEmits(['close', 'invited']);

// The limits of a refusal are newer than the ones the window opened with
const currentLimits = ref(props.limits);
const results = ref(/** @type {ReturnType<typeof resultsByAddress>|null} */ (null));

/** The level options for the addresses in the field, as typed so far. @param {unknown} text */
function optionsFor(text) {
    const addresses = splitAddresses(text);
    const currents = addresses.length ? addresses.map(address => levelOfAddress(props.people, address)) : [null];
    return levelOptions(currentLimits.value, currents);
}

const open = optionsFor('').filter(option => !option.disabled);
const only = props.fixedOrganization || (props.organizations.length === 1 ? props.organizations[0].slug : '');
const initialValues = {
    emails: '',
    organizations: only ? [only] : [],
    permissions: (open.find(option => option.value === DEFAULT_PERMISSION_LEVEL) ?? open[0])?.value ?? null
};

const resolver = createResolver({
    emails: addressesProblem,
    organizations: value => (value?.length ? null : 'Choose at least one organization.'),
    permissions: (value, values) => {
        const option = optionsFor(values.emails).find(o => o.value === value);
        if (!option) return 'Choose the permissions.';
        return option.disabled ? 'The plan has no free place for these permissions.' : null;
    }
});

const { formRef, busy, formError, submit, errorOf, submitForm } = useHubForm({
    fields: ['emails', 'organizations', 'permissions'],
    aliases: { email: 'emails' },
    formMessage: error => {
        const limits = /** @type {any} */ (error)?.limits;
        if (limits) currentLimits.value = limits;
        return formMessageOf(error);
    }
});

const names = computed(() => new Map(props.organizations.map(org => [org.slug, org.name || org.slug])));
const organizationName = slug => names.value.get(slug) ?? slug;

async function invite(values) {
    const slugs = props.fixedOrganization ? [props.fixedOrganization] : values.organizations;
    const answer = await reg.team.invite(splitAddresses(values.emails), slugs.map(slug => ({ slug, permissions: values.permissions })));
    results.value = resultsByAddress(answer.results);
    emit('invited');
}
</script>

<style scoped>
.field-help {
    display: block;
    margin-top: var(--ddb-spacing-xs);
    color: var(--ddb-text-muted);
}

.invite-organizations {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
}

.invite-organizations legend {
    font-size: inherit;
    margin-bottom: var(--ddb-spacing-xs);
}

.invite-organization-list {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--ddb-spacing-xs);
    max-height: 12rem;
    overflow-y: auto;
}

.invite-organization {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    padding: 0.125rem;
    overflow-wrap: anywhere;
}

.invite-full {
    margin: var(--ddb-spacing-xs) 0 0;
    color: var(--ddb-warning-text);
}

.invite-results {
    list-style: none;
    padding: 0;
    overflow-wrap: anywhere;
}

.invite-results > li {
    margin-bottom: var(--ddb-spacing-md);
}

.invite-sent {
    margin: 0;
    color: var(--ddb-text-secondary);
}
</style>
