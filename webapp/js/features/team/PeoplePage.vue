<template>
    <div class="people-page page-scroll page-scroll-column">
        <LoadingSpinner v-if="reading" />

        <ResourceState v-else-if="state === 'absent'" kind="not-found" resource="page" :name="route.path" />

        <PlanFeatureNotice v-else-if="state === 'noTeam'" title="People">
            With a team you invite colleagues and clients by e-mail to your organizations, and choose what each of them can do.
        </PlanFeatureNotice>

        <EmptyState v-else-if="state === 'noOrganizations'" title="Create an organization first">
            <p>You invite people to the organizations that you own. <RouterLink :to="{ name: 'Organizations' }">Go to Organizations</RouterLink></p>
        </EmptyState>

        <template v-else>
            <div class="top-banner people-header">
                <div>
                    <h1>People</h1>
                    <p v-if="data" class="people-usage" data-usage>{{ usageText(data.limits) }}</p>
                </div>
                <ActionButton v-if="data" icon="fa-solid fa-user-plus" label="Invite" show-label data-invite
                              :disabled="planFull(data.limits)" :disabled-reason="fullPlacesText(data.limits)" @click="openInvite" />
            </div>

            <Tabs :value="tab" class="mb-3" @update:value="goToTab">
                <TabList>
                    <Tab value="people" :pt="{ root: { id: 'people-tab-people', 'aria-controls': 'people-panel' } }">People</Tab>
                    <Tab value="activity" :pt="{ root: { id: 'people-tab-activity', 'aria-controls': 'people-panel' } }">Activity</Tab>
                </TabList>
            </Tabs>

            <div id="people-panel" role="tabpanel" :aria-labelledby="`people-tab-${tab}`">
                <ActivityList v-if="tab === 'activity'" />
                <template v-else>
                    <MessageBox v-if="actionError" severity="error" role="alert" closable @close="actionError = ''">{{ actionError }}</MessageBox>

                    <MessageBox v-if="loadError" severity="error">
                        {{ loadError }}
                        <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" data-retry
                                @click="load" />
                    </MessageBox>
                    <LoadingSpinner v-else-if="!data" />
                    <template v-else>
                        <MessageBox v-if="fullPlacesText(data.limits)" severity="warn" class="mb-3" data-full>
                            {{ fullPlacesText(data.limits) }} <PlansLink />
                        </MessageBox>

                        <EmptyState v-if="onlyOwner" title="Invite your first person">
                            <p>Invite a colleague or a client by e-mail to one or more of your organizations.</p>
                        </EmptyState>
                        <PeopleList v-else :people="people" :limits="data.limits" :busy="busy" :invitation-busy="invitations.busy.value"
                                    @change-level="changeLevel" @remove="remove" @remove-all="removeAll"
                                    @change-invitation="invitations.changeLevel" @send-again="invitations.sendAgain"
                                    @cancel-invitation="invitations.cancel" />
                    </template>
                </template>
            </div>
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
import PlansLink from '@/components/PlansLink.vue';
import ResourceState from '@/components/ResourceState.vue';
import ActivityList from './ActivityList.vue';
import InviteDialog from './InviteDialog.vue';
import PeopleList from './PeopleList.vue';
import { useInvitationActions } from './useInvitationActions';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useAuthStore } from '@/stores/auth';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { notify } from '@/libs/notify';
import { escapeHtml } from '@/libs/sanitize';
import { peoplePageState } from '@/libs/team/access';
import { fullPlacesText, planFull, usageText } from '@/libs/team/limits';
import { buildPeople } from '@/libs/team/people';

defineOptions({ name: 'PeoplePage' });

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
const onlyOwner = computed(() => people.value.every(person => person.isOwner));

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

function openInvite() {
    dialogs.open(InviteDialog, {
        organizations: data.value.organizations,
        limits: data.value.limits,
        people: people.value,
        onInvited: load
    });
}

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

const nameOf = membership => membership.name || membership.slug;

const changeLevel = (person, membership, permissions) =>
    change(() => reg.orgs.updateMemberPermissions(membership.slug, person.userName, permissions), 'Permissions saved');

async function remove(person, membership) {
    const confirmed = await confirm({
        title: 'Remove member',
        message: `Remove <strong>${escapeHtml(person.userName)}</strong> from <strong>${escapeHtml(nameOf(membership))}</strong>?`
            + ' The data and the share links that this person made stay.',
        confirmText: 'Remove',
        danger: true
    });
    if (confirmed) await change(() => reg.orgs.removeOrganizationMember(membership.slug, person.userName), 'Member removed');
}

async function removeAll(person) {
    const confirmed = await confirm({
        title: 'Remove from all organizations',
        message: `Remove <strong>${escapeHtml(person.userName)}</strong> from all your organizations?`
            + ' The data and the share links that this person made stay.',
        confirmText: 'Remove from all',
        danger: true
    });
    if (confirmed) await change(() => reg.team.removePerson(person.userName), 'Person removed');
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
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
    margin-bottom: var(--ddb-spacing-md);
}

.people-header h1 {
    margin: 0;
}

.people-usage {
    margin: var(--ddb-spacing-xs) 0 0;
    color: var(--ddb-text-secondary);
}
</style>
