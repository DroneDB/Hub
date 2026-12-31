<template>
    <div class="people-page page-scroll page-scroll-column">
        <LoadingSpinner v-if="reading" />

        <ResourceState v-else-if="state === 'absent'" kind="not-found" resource="page" :name="route.path" />

        <template v-else>
            <div class="people-header">
                <span class="people-icon d-none d-sm-flex" aria-hidden="true"><i class="fa-solid fa-users" /></span>
                <div class="people-identity">
                    <h1>People</h1>
                    <p class="people-description d-none d-sm-block">Everyone who can work on your organizations.</p>
                </div>
                <ActionButton v-if="state === 'ready' && data" icon="fa-solid fa-user-plus" label="Invite" show-label data-invite
                              :disabled="!!inviteBlocked" :disabled-reason="inviteBlocked" @click="openInvite()" />
            </div>

            <PlanFeatureNotice v-if="state === 'noTeam'" title="Work with colleagues and clients" :points="TEAM_POINTS" />

            <EmptyState v-else-if="state === 'noOrganizations'" title="Create an organization first">
                <p>You invite people to the organizations that you own. <RouterLink :to="{ name: 'Organizations' }">Go to Organizations</RouterLink></p>
            </EmptyState>

            <template v-else>
                <PlanUsage v-if="data" :limits="data.limits" />

                <Tabs :value="tab" class="mb-3" @update:value="goToTab">
                    <TabList>
                        <Tab value="people" :pt="{ root: { id: 'people-tab-people', 'aria-controls': 'people-panel' } }">
                            <i class="fa-solid fa-users me-2" aria-hidden="true" />People
                        </Tab>
                        <Tab value="activity" :pt="{ root: { id: 'people-tab-activity', 'aria-controls': 'people-panel' } }">
                            <i class="fa-solid fa-clock-rotate-left me-2" aria-hidden="true" />Activity
                        </Tab>
                    </TabList>
                </Tabs>

                <div id="people-panel" role="tabpanel" :aria-labelledby="`people-tab-${tab}`">
                    <ActivityList v-if="tab === 'activity'" :organization-names="organizationNames" />
                    <template v-else>
                        <MessageBox v-if="actionError" severity="error" role="alert" closable @close="actionError = ''">{{ actionError }}</MessageBox>

                        <MessageBox v-if="loadError" severity="error">
                            {{ loadError }}
                            <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" data-retry
                                    @click="load" />
                        </MessageBox>
                        <LoadingSpinner v-else-if="!data" />
                        <template v-else>
                            <PlacesNotice :limits="data.limits" class="mb-3" />

                            <div v-if="onlyOwner" class="people-empty">
                                <span class="people-icon" aria-hidden="true"><i class="fa-solid fa-user-plus" /></span>
                                <h2>Invite your first person</h2>
                                <p>Add colleagues who edit, and clients who only view. They do not need a plan of their own.</p>
                                <ActionButton icon="fa-solid fa-user-plus" label="Invite" show-label
                                              :disabled="!!inviteBlocked" :disabled-reason="inviteBlocked" @click="openInvite()" />
                            </div>
                            <template v-else>
                                <PeopleList :people="members" @manage="manage" />
                                <template v-if="data.invitations.length > 0">
                                    <h2 class="people-invitations">Invitations</h2>
                                    <InvitationTable :invitations="data.invitations" :options-of="optionsOfInvitation"
                                                     :busy="invitations.busy.value !== null" @change-level="invitations.changeLevel"
                                                     @send-again="invitations.sendAgain" @cancel="invitations.cancel" />
                                </template>
                            </template>
                        </template>
                    </template>
                </div>
            </template>
        </template>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * PeoplePage - /people/:tab?: the people of the organizations the user owns, the invitations, the use of the plan, and
 * the activity log. A user whose plan has no team reads here what a team is.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Tab from 'primevue/tab';
import Tabs from 'primevue/tabs';
import TabList from '@/components/HubTabList.js';
import ActionButton from '@/components/ActionButton.vue';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import PlanFeatureNotice from '@/components/PlanFeatureNotice.vue';
import ResourceState from '@/components/ResourceState.vue';
import ActivityList from './ActivityList.vue';
import InvitationTable from './InvitationTable.vue';
import InviteDialog from './InviteDialog.vue';
import PeopleList from './PeopleList.vue';
import PersonDialog from './PersonDialog.vue';
import PlacesNotice from './PlacesNotice.vue';
import PlanUsage from './PlanUsage.vue';
import { useInvitationActions } from './useInvitationActions';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useAuthStore } from '@/stores/auth';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { notify } from '@/libs/notify';
import { escapeHtml } from '@/libs/sanitize';
import { peoplePageState } from '@/libs/team/access';
import { fullPlacesText, levelOptions, planFull } from '@/libs/team/limits';
import { buildPeople, highestLevel, levelOfAddress } from '@/libs/team/people';

defineOptions({ name: 'PeoplePage' });

const TEAM_POINTS = [
    'Invite people by e-mail. They do not need a plan.',
    'Choose what each person can do in each organization.',
    'See who changed what, and when.'
];

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dialogs = useDialogs();
const confirm = useConfirm(dialogs);

const reading = ref(!auth.account);
const state = computed(() => peoplePageState(!!auth.feature(Features.INVITATIONS), auth.account));
const tab = computed(() => (route.params.tab === 'activity' ? 'activity' : 'people'));
const goToTab = id => router.replace({ name: 'People', params: { tab: id === 'people' ? '' : id } });

// The answer of GET /team/people
const data = ref(/** @type {any} */ (null));
const loadError = ref('');
const actionError = ref('');
const busy = ref(false);
const people = computed(() => buildPeople(data.value));
const members = computed(() => people.value.filter(person => person.userName));
const onlyOwner = computed(() => people.value.every(person => person.isOwner));
const organizationNames = computed(() => Object.fromEntries((data.value?.organizations ?? []).map(org => [org.slug, org.name || org.slug])));
const inviteBlocked = computed(() => (planFull(data.value?.limits) ? fullPlacesText(data.value.limits) : ''));

/** Reads the list; the one on the screen stays while it is read again. */
async function load() {
    loadError.value = '';
    try {
        data.value = await reg.team.getPeople();
    } catch (e) {
        data.value = null;
        loadError.value = e.message || 'Cannot read the people';
    }
}

const invitations = useInvitationActions({ dialogs, notify, changed: load, failed: message => { actionError.value = message; } });

const optionsOfInvitation = invitation => levelOptions(data.value?.limits, [levelOfAddress(people.value, invitation.email)]);

/** @param {{ emails?: string[], organizations?: { slug: string, name?: string }[] }} [start]  what the form starts with */
function openInvite({ emails, organizations } = {}) {
    dialogs.open(InviteDialog, () => ({
        emails,
        organizations: organizations ?? data.value?.organizations ?? [],
        limits: data.value?.limits,
        people: people.value,
        onInvited: load
    }));
}

/** The organizations of the account that a member is not in. */
function otherOrganizations(person) {
    const joined = new Set(person.organizations.map(membership => membership.slug));
    return (data.value?.organizations ?? []).filter(org => !joined.has(org.slug));
}

// The window of one member, while it is open: { key, close }
let managed = null;

function manage(person) {
    actionError.value = '';
    const current = () => members.value.find(p => p.key === person.key) ?? person;
    const handle = dialogs.open(PersonDialog, () => ({
        person: current(),
        options: levelOptions(data.value?.limits, [highestLevel(current())]),
        busy: busy.value,
        error: actionError.value,
        canAdd: !!current().email && otherOrganizations(current()).length > 0,
        addBlocked: inviteBlocked.value,
        onChangeLevel: (membership, permissions) => changeLevel(current(), membership, permissions),
        onRemove: membership => remove(current(), [membership], false),
        onRemoveAll: () => remove(current(), current().organizations, true),
        onAdd: () => openInvite({ emails: [current().email], organizations: otherOrganizations(current()) })
    }));
    managed = { key: person.key, close: handle.close };
    handle.then(() => { managed = null; });
}

// A person who is a member no more has no window
watch(members, list => {
    if (managed && !list.some(person => person.key === managed.key)) managed.close();
});

/** A change of a member: the list is read again after it, and a refusal is then shown. */
async function change(request, done) {
    if (busy.value) return;
    busy.value = true;
    actionError.value = '';
    let refusal = '';
    try {
        await request();
        notify.success(done, { summary: 'People' });
    } catch (e) {
        refusal = e.message || 'The request failed';
    }
    await load();
    actionError.value = refusal;
    busy.value = false;
}

const changeLevel = (person, membership, permissions) =>
    change(() => reg.orgs.updateMemberPermissions(membership.slug, person.userName, permissions), 'Permissions saved');

/** "<strong>A</strong>, <strong>B</strong> and <strong>C</strong>" */
function namesOf(memberships) {
    const names = memberships.map(m => `<strong>${escapeHtml(m.name || m.slug)}</strong>`);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('');
}

/** Removes a member from the organizations of `memberships`; `all`: from every organization, with one request. */
async function remove(person, memberships, all) {
    const name = escapeHtml(person.userName);
    const confirmed = await confirm({
        title: `Remove ${person.userName}?`,
        message: `<p>${name} loses access to ${namesOf(memberships)} at once.</p>`
            + `<p class="text-muted">The datasets and share links that ${name} made stay in your organizations.</p>`,
        confirmText: memberships.length > 1 ? `Remove from ${memberships.length} organizations` : 'Remove',
        danger: true
    });
    if (!confirmed) return;
    if (all) await change(() => reg.team.removePerson(person.userName), 'Person removed');
    else await change(() => reg.orgs.removeOrganizationMember(memberships[0].slug, person.userName), 'Member removed');
}

watch(state, value => { if (value === 'ready') void load(); }, { immediate: true });

// The account is read when the page loads and after a sign-in; a read that failed is made again here
onMounted(async () => {
    if (!reading.value) return;
    await auth.refreshAccount();
    reading.value = false;
});
</script>

<style scoped>
.people-page {
    padding-block: var(--ddb-spacing-md);
}

.people-header {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-md);
    padding-bottom: var(--ddb-spacing-md);
}

.people-identity {
    flex: 1;
    min-width: 0;
}

.people-identity h1 {
    margin: 0;
}

.people-description {
    margin: 0;
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

.people-icon {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    border-radius: var(--ddb-radius-md);
    background: var(--p-primary-50);
    color: var(--p-primary-color);
    font-size: var(--ddb-font-size-lg);
}

/* The line under the heading; a phone has the room for the content only */
@media only screen and (min-width: 576px) {
    .people-header {
        border-bottom: var(--ddb-border-width) solid var(--ddb-border-separator);
    }
}

.people-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--ddb-spacing-md);
    max-width: 24rem;
    margin: var(--ddb-spacing-xl) auto;
    text-align: center;
}

.people-empty h2,
.people-empty p {
    margin: 0;
}

.people-empty p {
    color: var(--ddb-text-secondary);
}

.people-invitations {
    margin-top: var(--ddb-spacing-xl);
}
</style>
