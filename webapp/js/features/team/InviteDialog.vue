<template>
    <Window id="inviteDialog" :title="results ? 'Invitations' : 'Invite people'" modal :size-class="results ? 'dialog-xl' : 'dialog-lg'" fixed-size :busy="busy"
            @confirm="onConfirm" @close="$emit('close')">
        <!-- What the request did: the links of a server without e-mail, else the result for each address -->
        <div v-if="results" role="status">
            <template v-if="links.length">
                <InvitationLinks :links="links" />
            </template>
            <MessageBox v-else-if="mailed > 0" severity="success" class="mb-3">
                {{ mailed === 1 ? '1 person gets an e-mail now.' : `${mailed} people get an e-mail now.` }}
            </MessageBox>
            <MessageBox v-for="group in notSent" :key="group.email" severity="warn" class="mb-3">
                The e-mail to {{ group.email }} was not sent. Use Send again later.
            </MessageBox>

            <table v-if="showTable" class="ui table stacked-table invite-results">
                <thead>
                    <tr>
                        <th>Address</th>
                        <th>Organization</th>
                        <th>Result</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="row in rows" :key="`${row.email} ${row.organization}`">
                        <td v-bind="stackedCell()"><strong>{{ row.email }}</strong></td>
                        <td v-bind="stackedCell()">{{ organizationName(row.organization) }}</td>
                        <td v-bind="stackedCell('Result')">
                            <Tag :severity="row.result === 'alreadyMember' ? 'secondary' : 'success'"
                                 :icon="row.result === 'alreadyMember' ? undefined : 'fa-solid fa-check'"
                                 :value="RESULT_TEXT[row.result] ?? row.result" />
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>

        <div v-else class="invite-form">
            <MessageBox v-if="formError" severity="error" role="alert" class="mb-3 form-error">{{ formError }}</MessageBox>

            <div class="mb-3">
                <label for="invite-emails" class="d-block mb-1 fw-semibold">E-mail addresses</label>
                <AddressChips ref="field" v-model="addresses" input-id="invite-emails" :invalid="!!emailsError" :readonly="busy"
                              :describedby="emailsError ? 'invite-emails-error' : 'invite-emails-help'" />
                <FieldError id="invite-emails-error" :message="emailsError" />
                <small v-if="!emailsError" id="invite-emails-help" class="field-help">
                    Up to {{ MAX_ADDRESSES }} addresses. Each person gets one e-mail. The link works for 7 days.
                </small>
            </div>

            <fieldset v-if="!fixedOrganization" class="invite-group"
                      :aria-describedby="organizationsError ? 'invite-organizations-error' : undefined">
                <legend>Organizations</legend>
                <div class="invite-organizations">
                    <div v-for="org in organizations" :key="org.slug" class="invite-choice">
                        <Checkbox v-model="chosen" :input-id="`invite-org-${org.slug}`" :value="org.slug" :disabled="busy" />
                        <label :for="`invite-org-${org.slug}`">{{ org.name || org.slug }}</label>
                    </div>
                </div>
                <FieldError id="invite-organizations-error" :message="organizationsError" />
            </fieldset>

            <PlacesNotice :limits="currentLimits" class="mb-3" />

            <fieldset class="invite-group" :aria-describedby="levelError ? 'invite-level-error' : undefined">
                <legend>Level in each organization</legend>
                <div v-for="option in options" :key="option.value" class="invite-choice invite-level" :class="{ unavailable: option.disabled }">
                    <RadioButton v-model="level" name="invite-level" :input-id="`invite-level-${option.value}`" :value="option.value"
                                 :disabled="option.disabled || busy" />
                    <label :for="`invite-level-${option.value}`">
                        <strong>{{ option.label }}</strong> <span>{{ permissionLevelExplanation(option.value, 'given') }}</span>
                    </label>
                    <Tag :severity="option.value > READ_ONLY_LEVEL ? 'info' : 'secondary'"
                         :value="option.value > READ_ONLY_LEVEL ? 'Editor' : 'Viewer'" />
                </div>
                <FieldError id="invite-level-error" :message="levelError" />
            </fieldset>

            <p v-if="after" class="invite-after" data-after>After this: {{ usageText(after) }}.</p>
        </div>

        <template #footer>
            <template v-if="results">
                <Button v-if="!links.length" severity="secondary" label="Invite more" data-more @click="more" />
                <Button label="Done" data-cancel @click="$emit('close')" />
            </template>
            <template v-else>
                <Button severity="secondary" label="Cancel" data-cancel :disabled="busy" @click="$emit('close')" />
                <Button icon="fa-solid fa-paper-plane" :label="sendLabel" data-confirm :disabled="busy || cannotSend" :loading="busy"
                        @click="send" />
            </template>
        </template>
    </Window>
</template>

<script setup>
/**
 * InviteDialog - invites addresses to organizations with one level, and then says what happened for each address: that
 * its e-mail went out, or, on a server without e-mail, its link.
 */
import { computed, nextTick, ref, watch } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import RadioButton from 'primevue/radiobutton';
import Tag from 'primevue/tag';
import Window from '@/components/HubWindow.vue';
import MessageBox from '@/components/MessageBox.vue';
import FieldError from '@/components/FieldError.vue';
import AddressChips from './AddressChips.vue';
import InvitationLinks from './InvitationLinks.vue';
import PlacesNotice from './PlacesNotice.vue';
import reg from '@/libs/api/sharedRegistry';
import { useHubForm } from '@/composables/useHubForm';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { permissionLevelExplanation, READ_ONLY_LEVEL } from '@/libs/datasetPermissions';
import { stackedCell } from '@/libs/responsiveColumns';
import { afterInvite, levelOptions, usageText } from '@/libs/team/limits';
import { levelOfAddress } from '@/libs/team/people';
import { addressesProblem, resultsByAddress, splitAddresses, wrongAddresses, MAX_ADDRESSES, RESULT_TEXT } from '@/libs/team/invitations';

defineOptions({ name: 'InviteDialog' });

const props = defineProps({
    /** `{ slug, name }` of the organizations one may invite to */
    organizations: { type: /** @type {import('vue').PropType<{ slug: string, name?: string }[]>} */ (Array), required: true },
    /** The only organization of the invitation, when the window is that of one organization */
    fixedOrganization: { type: String, default: '' },
    /** The addresses the field starts with */
    emails: { type: /** @type {import('vue').PropType<string[]>} */ (Array), default: () => [] },
    limits: { type: /** @type {import('vue').PropType<import('@/libs/team/limits').Limits>} */ (Object), default: null },
    /** The persons of the account (libs/team/people.js): a person who has a place already needs no new one */
    people: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Person[]>} */ (Array), default: () => [] }
});
// invited: the lists behind the window are out of date
const emit = defineEmits(['close', 'invited']);

const field = ref(/** @type {any} */ (null));
const addresses = ref(splitAddresses((props.emails ?? []).join(' ')));
const only = props.fixedOrganization || (props.organizations.length === 1 ? props.organizations[0].slug : '');
const chosen = ref(/** @type {string[]} */ (only ? [only] : []));
// Whether Send was pressed: a choice that is missing is said from then on
const attempted = ref(false);
const results = ref(/** @type {ReturnType<typeof resultsByAddress>|null} */ (null));

// The limits of a refusal are newer than the ones of the lists behind the window
const refusedLimits = ref(/** @type {import('@/libs/team/limits').Limits|null} */ (null));
const currentLimits = computed(() => refusedLimits.value ?? props.limits);
const currents = computed(() => addresses.value.map(address => levelOfAddress(props.people, address)));
const options = computed(() => levelOptions(currentLimits.value, currents.value.length ? currents.value : [null]));

// The first level that has a free place
const level = ref(options.value.find(option => !option.disabled)?.value ?? READ_ONLY_LEVEL);

const { busy, formError, serverErrors, submit } = useHubForm({
    fields: ['emails', 'organizations', 'permissions'],
    aliases: { email: 'emails' },
    formMessage: error => {
        refusedLimits.value = /** @type {any} */ (error)?.limits ?? refusedLimits.value;
        return formMessageOf(error);
    }
});

// What the server said of a value is about the value it was sent
watch([addresses, chosen, level], () => {
    for (const name of Object.keys(serverErrors)) delete serverErrors[name];
    formError.value = '';
});

const levelBlocked = computed(() => !!options.value.find(option => option.value === level.value)?.disabled);
const emailsError = computed(() => {
    if (serverErrors.emails) return serverErrors.emails;
    const wrong = wrongAddresses(addresses.value).length > 0 || addresses.value.length > MAX_ADDRESSES;
    return wrong || attempted.value ? addressesProblem(addresses.value) ?? '' : '';
});
const organizationsError = computed(() => serverErrors.organizations
    || (attempted.value && !chosen.value.length ? 'Choose at least one organization.' : ''));
const levelError = computed(() => serverErrors.permissions
    || (levelBlocked.value ? 'The plan has no free place for these permissions.' : ''));
// What is wrong with what was typed stops Send; a choice that is still missing is said when Send is pressed
const cannotSend = computed(() => levelBlocked.value || (addresses.value.length > 0 && !!addressesProblem(addresses.value)));

const after = computed(() => (currentLimits.value && !cannotSend.value && currents.value.length
    ? afterInvite(currentLimits.value, currents.value, level.value)
    : null));
const sendLabel = computed(() => {
    const count = addresses.value.length;
    if (!count) return 'Send invitations';
    return count === 1 ? 'Send 1 invitation' : `Send ${count} invitations`;
});

const names = computed(() => new Map(props.organizations.map(org => [org.slug, org.name || org.slug])));
const organizationName = slug => names.value.get(slug) ?? slug;

const rows = computed(() => (results.value ?? []).flatMap(group => group.lines.map(line => ({ email: group.email, ...line }))));
const links = computed(() => (results.value ?? []).filter(group => group.acceptUrl)
    .map(group => ({ email: group.email, link: /** @type {string} */ (group.acceptUrl) })));
const invited = computed(() => (results.value ?? []).filter(group => group.invited));
const mailed = computed(() => invited.value.filter(group => group.sent && !group.acceptUrl).length);
const notSent = computed(() => invited.value.filter(group => !group.sent && !group.acceptUrl));
// With links alone the table adds nothing, unless an address got another answer than a new invitation
const showTable = computed(() => !links.value.length || rows.value.some(row => row.result !== 'invited'));

async function send() {
    attempted.value = true;
    // What is still in the field counts
    await nextTick();
    const valid = !addressesProblem(addresses.value) && chosen.value.length > 0 && !levelBlocked.value;
    if (!valid) {
        field.value?.focus();
        return;
    }
    await submit(async () => {
        const answer = await reg.team.invite(addresses.value, chosen.value.map(slug => ({ slug, permissions: level.value })));
        results.value = resultsByAddress(answer.results);
        emit('invited');
    }, { valid, values: {} });
}

// Enter in the window: the results have nothing to confirm
function onConfirm() {
    if (!results.value) void send();
}

/** The form again, with the organizations and the level as they were. */
function more() {
    addresses.value = [];
    attempted.value = false;
    refusedLimits.value = null;
    results.value = null;
}
</script>

<style scoped>
.field-help {
    display: block;
    margin-top: var(--ddb-spacing-xs);
    color: var(--ddb-text-secondary);
}

.invite-group {
    min-width: 0;
    margin: 0 0 var(--ddb-spacing-md);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    border: var(--ddb-border-width) solid var(--ddb-border-medium);
    border-radius: var(--ddb-radius-md);
}

.invite-group legend {
    float: none;
    width: auto;
    margin: 0;
    padding: 0 var(--ddb-spacing-xs);
    font-size: inherit;
    font-weight: 600;
}

.invite-organizations {
    max-height: 12rem;
    overflow-y: auto;
}

.invite-choice {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs);
    overflow-wrap: anywhere;
}

.invite-level label {
    flex: 1;
    min-width: 0;
}

.invite-level label span {
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

.invite-level.unavailable label {
    opacity: var(--p-disabled-opacity, 0.6);
}

.invite-after {
    margin: 0;
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

/* A phone: what a level does goes under its name, and Viewer or Editor under that, so the name has the width */
@media only screen and (max-width: 575.98px) {
    .invite-group {
        padding-inline: var(--ddb-spacing-sm);
    }

    .invite-level {
        flex-wrap: wrap;
    }

    .invite-level label {
        flex-basis: calc(100% - 3rem);
    }

    .invite-level label span {
        display: block;
    }

    .invite-level .p-tag {
        margin-left: 2rem;
    }
}
</style>
