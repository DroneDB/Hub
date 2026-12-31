<template>
    <div>
        <Window id="organizationMembersDialog" :title="`Members of ${orgName || orgSlug}`" modal size-class="dialog-xl" fixed-size
                @close="$emit('close')">
            <div class="members-dialog">
                <!-- Loading state -->
                <div v-if="loading" class="ui active centered inline loader" />

                <!-- Error message -->
                <MessageBox v-if="error" severity="error" @close="error = null">
                    <strong>Error</strong>: {{ error }}
                </MessageBox>

                <!-- Feature disabled message -->
                <MessageBox v-if="!featureEnabled" severity="info">
                    <strong>Feature Disabled</strong>
                    <p>Organization member management is disabled on this server.</p>
                </MessageBox>

                <Tabs v-if="featureEnabled && showActivity" v-model:value="tab" class="mb-3">
                    <TabList>
                        <Tab value="members" :pt="{ root: { id: 'members-tab-members' } }">Members</Tab>
                        <Tab value="activity" :pt="{ root: { id: 'members-tab-activity' } }">Activity</Tab>
                    </TabList>
                </Tabs>

                <ActivityList v-if="featureEnabled && showActivity && tab === 'activity'" :org="orgSlug" :show-organization="false" />

                <!-- Members list -->
                <div v-else-if="featureEnabled">
                    <!-- The use of the plan, and Invite -->
                    <div v-if="team" class="team-bar mb-3">
                        <span class="team-usage" data-usage>{{ usageText(team.limits) }} in the whole account</span>
                        <ActionButton icon="fa-solid fa-user-plus" label="Invite" show-label data-invite
                                      :disabled="planFull(team.limits)" :disabled-reason="fullPlacesText(team.limits)" @click="openInvite" />
                    </div>
                    <PlacesNotice v-if="team" :limits="team.limits" class="mb-3" />
                    <MessageBox v-if="teamError" severity="warn" class="mb-3" data-team-error>
                        {{ teamError }} <PlansLink />
                    </MessageBox>

                    <!-- Add member by user name -->
                    <div v-if="mayAddByName" class="mb-3">
                        <h3>Add Member</h3>
                        <div class="d-flex gap-3 flex-wrap align-items-start">
                            <div style="flex: 7 1 12rem;">
                                <label for="organization-members-dialog-user" class="d-block mb-1 fw-semibold">User name</label>
                                <InputText id="organization-members-dialog-user" v-model.trim="newMember.userName" class="w-100" autocomplete="off" spellcheck="false" placeholder="Exact user name"
                                           :invalid="!!userNameError" :aria-invalid="userNameError ? 'true' : undefined"
                                           :aria-describedby="userNameError ? 'organization-members-dialog-user-error organization-members-dialog-user-hint' : 'organization-members-dialog-user-hint'"
                                           @input="userNameError = ''" @keyup.enter="addMember" />
                                <!-- The Registry names the field of its refusal (errors.userName): 'No user named x' shows here, not in the banner -->
                                <FieldError id="organization-members-dialog-user-error" :message="userNameError" />
                                <small id="organization-members-dialog-user-hint" class="d-block mt-1 text-muted">Type the exact user name; it is checked when you add the member.</small>
                            </div>
                            <div style="flex: 5 1 9rem;">
                                <label id="organization-members-dialog-permissions-label" for="organization-members-dialog-permissions" class="d-block mb-1 fw-semibold">Permissions</label>
                                <Select v-model="newMember.permissions" input-id="organization-members-dialog-permissions" aria-labelledby="organization-members-dialog-permissions-label" :options="permissionsOptions" option-label="label" option-value="value" class="w-100" />
                            </div>
                            <div style="flex: 0 0 auto;">
                                <span class="d-block mb-1" aria-hidden="true">&nbsp;</span>
                                <Button :disabled="!canAdd" icon="fa-solid fa-plus" label="Add" @click="addMember" />
                            </div>
                        </div>
                    </div>

                    <!-- The members, then the invitations -->
                    <!-- The table scrolls in a box of its own with a sticky header: what is above and the Close button in
                         the footer stay in view however many members there are -->
                    <div v-if="members.length > 0 || invited.length > 0" class="members-scroll">
                        <table class="ui table stacked-table">
                            <thead>
                                <tr>
                                    <th>Person</th>
                                    <th>Level</th>
                                    <th :class="stackedFrom('sm')">Since</th>
                                    <th v-if="canManageMembers"><span class="visually-hidden">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="member in members" :key="member.userName">
                                    <td class="member-person">
                                        <strong><AddressText :address="member.userName" /></strong>
                                        <small v-if="member.email" class="member-detail"><AddressText :address="member.email" /></small>
                                    </td>
                                    <td v-bind="stackedCell('Level')" class="level-cell">
                                        <Select v-if="canManageMembers"
                                                :model-value="member.permissions"
                                                :aria-label="`Permissions of ${member.userName}`"
                                                :options="optionsOf(member)"
                                                option-label="label"
                                                option-value="value"
                                                option-disabled="disabled"
                                                class="w-100"
                                                @update:model-value="value => changePermission(member, value)" />
                                        <span v-else>{{ permissionLabel(member) }}</span>
                                    </td>
                                    <td v-bind="stackedCell('Since', 'sm')">
                                        <span v-if="member.grantedAt">
                                            {{ formatDayMonth(member.grantedAt) }}
                                            <span v-if="member.grantedBy"> by {{ member.grantedBy }}</span>
                                        </span>
                                        <span v-else>-</span>
                                    </td>
                                    <td v-if="canManageMembers" class="cell-actions">
                                        <!-- On a phone only the icon, named for the member -->
                                        <Button severity="danger" text size="small" class="member-remove" :disabled="removingMember === member.userName"
                                                icon="fa-solid fa-trash" label="Remove" :aria-label="`Remove ${member.userName}`" @click="removeMember(member)" />
                                    </td>
                                </tr>
                                <tr v-for="invitation in invited" :key="invitation.id" data-invitation>
                                    <td class="member-person">
                                        <strong><AddressText :address="invitation.email" /></strong>
                                        <small class="member-detail">Invitation, {{ invitationStatus(invitation, now).text.toLowerCase() }}</small>
                                    </td>
                                    <td v-bind="stackedCell('Level')" class="level-cell">
                                        <InvitationLevel :invitation="invitation" :options="optionsOfAddress(invitation.email)"
                                                         :busy="invitationBusy !== null"
                                                         @change-level="value => invitationActions.changeLevel(invitation, value)" />
                                    </td>
                                    <td v-bind="stackedCell('Since', 'sm')">
                                        {{ formatDayMonth(invitation.createdAt) }} by {{ invitation.invitedBy }}
                                    </td>
                                    <td v-bind="stackedCell()" class="cell-actions">
                                        <InvitationButtons :invitation="invitation" :busy="invitationBusy !== null"
                                                           @send-again="invitationActions.sendAgain(invitation)"
                                                           @cancel="invitationActions.cancel(invitation)" />
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>

                    <div v-else>
                        <MessageBox severity="info">
                            No members in this organization yet.
                        </MessageBox>
                    </div>
                </div>

            </div>

            <template #footer>
                <Button severity="secondary" label="Close" @click="$emit('close')" />
            </template>

            <ConfirmDialog v-if="removeMemberDialogOpen"
                           title="Remove Member"
                           :message="removeMemberMessage"
                           confirm-text="Remove"
                           cancel-text="Cancel"
                           confirm-button-class="danger"
                           @close="handleRemoveMemberDialogClose" />

            <ConfirmDialog v-if="selfDemotion"
                           title="Remove your admin rights?"
                           :message="selfDemotionMessage"
                           confirm-text="Remove my admin rights"
                           cancel-text="Cancel"
                           confirm-button-class="danger"
                           @close="handleSelfDemotionClose" />

            <DialogHost :dialogs="dialogs" />
        </Window>
    </div>
</template>

<script>
import Window from '@/components/HubWindow.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import Select from 'primevue/select';
import InputText from 'primevue/inputtext';
import Button from 'primevue/button';
import Tab from 'primevue/tab';
import Tabs from 'primevue/tabs';
import TabList from '@/components/HubTabList.js';
import ActionButton from '@/components/ActionButton.vue';
import AddressText from '@/components/AddressText.vue';
import DialogHost from '@/components/DialogHost.vue';
import PlansLink from '@/components/PlansLink.vue';
import ActivityList from '@/features/team/ActivityList.vue';
import InvitationButtons from '@/features/team/InvitationButtons.vue';
import InvitationLevel from '@/features/team/InvitationLevel.vue';
import PlacesNotice from '@/features/team/PlacesNotice.vue';
import InviteDialog from '@/features/team/InviteDialog.vue';
import { useInvitationActions } from '@/features/team/useInvitationActions';
import { useDialogs } from '@/composables/useDialogs';
import { fullPlacesText, levelOptions, planFull, usageText } from '@/libs/team/limits';
import { invitationStatus } from '@/libs/team/invitations';
import { useNow } from '@/composables/useTimers';
import { buildPeople, highestLevel, levelOfAddress } from '@/libs/team/people';
import { notify } from '@/libs/notify';
import MessageBox from '@/components/MessageBox.vue';
import FieldError from '@/components/FieldError.vue';
import { fieldErrorsOf } from '@/libs/forms/serverErrors';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { formatDayMonth } from '@/libs/format';
import { escapeHtml } from '@/libs/sanitize';
import { stackedFrom, stackedCell } from '@/libs/responsiveColumns';
import { ADMIN_LEVEL, DEFAULT_PERMISSION_LEVEL, PERMISSION_LEVEL_OPTIONS } from '@/libs/datasetPermissions';

// The server sends the members in the order of its table (the Registry sorts them too, but an older one does not):
// by user name, upper and lower case alike
const sortByUserName = members => [...members].sort((a, b) => a.userName.localeCompare(b.userName, undefined, { sensitivity: 'base' }));

export default {
    components: {
        Window, ConfirmDialog, Select, InputText, Button, MessageBox, FieldError, Tab, Tabs, TabList, ActionButton, AddressText, DialogHost,
        PlansLink, PlacesNotice, ActivityList, InvitationButtons, InvitationLevel
    },

    props: {
        orgSlug: { type: String, required: true },
        // The name of the organization, for the title
        orgName: { type: String, default: '' },
        canManageMembers: { type: Boolean, default: false }
    },
    // permissions-changed: the user changed their own permissions or left the organization (the parent
    // reads them again and passes canManageMembers: false once they may no longer manage the members)
    emits: ['close', 'permissions-changed'],
    setup() {
        const dialogs = useDialogs();
        // What the invitation actions do after a request is the component's (created())
        const after = {
            changed: /** @type {() => unknown} */ (() => {}),
            failed: /** @type {(message: string) => void} */ (() => {})
        };
        const invitationActions = useInvitationActions({
            dialogs, notify, changed: () => after.changed(), failed: message => after.failed(message)
        });
        return {
            stackedFrom, stackedCell, usageText, planFull, fullPlacesText, invitationStatus, formatDayMonth, dialogs, after,
            invitationActions, invitationBusy: invitationActions.busy, now: useNow()
        };
    },

    data() {
        return {
            loading: true,
            error: null,
            // The refusal of the user name the Registry answered with, shown at the field
            userNameError: '',
            featureEnabled: false,
            // Whether the server invites people by e-mail address
            invitationsOn: false,
            tab: 'members',
            // The limits and the invitations of the organization, for who may manage its members; null without them
            team: null,
            // Why the Registry gives none (the owner's plan has no team)
            teamError: '',
            members: [],
            addingMember: false,
            removingMember: null,
            newMember: {
                userName: '',
                permissions: DEFAULT_PERMISSION_LEVEL
            },
            removeMemberDialogOpen: false,
            memberToRemove: null,
            // Your own row dropping below Admin, waiting for the answer: { member, previous }
            selfDemotion: null,
            permissionsOptions: PERMISSION_LEVEL_OPTIONS
        };
    },

    computed: {
        showActivity() {
            return this.invitationsOn && this.canManageMembers;
        },
        // A server can leave adding by user name to its administrators, as a name tells who has an account; an older
        // one says nothing, and whoever manages the members adds
        mayAddByName() {
            return this.canManageMembers
                && (reg.features.value(Features.ADD_MEMBER_BY_NAME) !== 'administrators' || reg.isAdmin());
        },
        // The open and ended invitations of the organization
        invited() {
            return this.team?.invitations ?? [];
        },
        // The members and the invited addresses of this organization, each once
        persons() {
            return buildPeople({
                people: this.members.map(m => /** @type {any} */ (
                    { userName: m.userName, email: m.email, isEditor: m.isEditor, organizations: [m] })),
                invitations: this.team?.invitations
            });
        },
        canAdd() {
            return !!this.newMember.userName.trim() && !this.addingMember;
        },
        // The messages are HTML: what the user typed or the server sent is escaped
        removeMemberMessage() {
            const name = this.memberToRemove ? this.memberToRemove.userName : '';
            return `Are you sure you want to remove <strong>${escapeHtml(name)}</strong> from this organization?`;
        },
        selfDemotionMessage() {
            const level = this.permissionsOptions.find(o => o.value === this.selfDemotion?.member.permissions)?.label ?? '';
            return `<p>You are changing your own permissions in this organization to <strong>${escapeHtml(level)}</strong>.</p>`
                + '<p>You will no longer be able to manage its members; only another admin can give you the rights back.</p>';
        }
    },

    watch: {
        // A user who gave up their own rights reads no invitations any more, and one who got them does
        canManageMembers() {
            void this.loadTeam();
        }
    },

    created() {
        this.after.changed = () => this.loadTeam();
        this.after.failed = message => { this.error = message; };
    },

    async mounted() {
        await this.loadData();
    },

    methods: {
        async loadData() {
            this.loading = true;
            this.error = null;

            try {
                // Check if feature is enabled
                this.featureEnabled = reg.features.get(Features.ORGANIZATION_MEMBER_MANAGEMENT);

                if (!this.featureEnabled) {
                    this.loading = false;
                    return;
                }

                this.invitationsOn = reg.features.get(Features.INVITATIONS);
                this.members = sortByUserName(await reg.orgs.getOrganizationMembers(this.orgSlug));
                await this.loadTeam();

            } catch (e) {
                this.error = e.message || 'Failed to load members';
                console.error('Failed to load organization members:', e);
            } finally {
                this.loading = false;
            }
        },

        // The limits and the invitations, read again after each change of them or of the members
        async loadTeam() {
            this.teamError = '';
            if (!this.invitationsOn || !this.canManageMembers) {
                this.team = null;
                return;
            }
            try {
                this.team = await reg.team.getInvitations(this.orgSlug);
            } catch (e) {
                this.team = null;
                // An organization without an owner has no invitations: there is nothing to say
                if (e.status !== 400) this.teamError = e.message || 'Failed to load invitations';
            }
        },

        optionsOf(member) {
            const person = this.persons.find(p => p.userName === member.userName);
            return levelOptions(this.team?.limits, [person ? highestLevel(person) : null]);
        },

        optionsOfAddress(email) {
            return levelOptions(this.team?.limits, [levelOfAddress(this.persons, email)]);
        },

        openInvite() {
            this.dialogs.open(InviteDialog, () => ({
                organizations: [{ slug: this.orgSlug, name: this.orgName || this.orgSlug }],
                fixedOrganization: this.orgSlug,
                limits: this.team?.limits,
                people: this.persons,
                onInvited: () => this.loadTeam()
            }));
        },

        // The user list is not exposed to organization owners: the name is typed and the
        // server says when there is no such user (or it is already a member)
        async addMember() {
            if (!this.canAdd) return;

            this.addingMember = true;
            this.error = null;
            this.userNameError = '';
            try {
                await reg.orgs.addOrganizationMember(
                    this.orgSlug,
                    this.newMember.userName.trim(),
                    this.newMember.permissions
                );

                // Refresh members list
                await this.loadData();

                // Reset form
                this.newMember.userName = '';
                this.newMember.permissions = DEFAULT_PERMISSION_LEVEL;

                this.$notify.success('Member added successfully', { summary: 'Member Added' });

            } catch (e) {
                const atField = fieldErrorsOf(e, {}, ['userName']).userName;
                if (atField) this.userNameError = atField;
                else this.error = e.message || 'Failed to add member';
            } finally {
                this.addingMember = false;
            }
        },

        isSelf(member) {
            return member.userName === reg.getUsername();
        },

        // The member DTO carries the level as a number: the name is the option's label
        permissionLabel(member) {
            return this.permissionsOptions.find(o => o.value === member.permissions)?.label ?? '';
        },

        // The row shows the new level at once; dropping your own row below Admin asks first and
        // puts the previous level back on Cancel
        changePermission(member, value) {
            const previous = member.permissions;
            if (value === previous) return;
            member.permissions = value;
            if (this.isSelf(member) && previous === ADMIN_LEVEL && value < ADMIN_LEVEL) {
                this.selfDemotion = { member, previous };
                return;
            }
            this.updatePermission(member);
        },

        handleSelfDemotionClose(action) {
            const { member, previous } = this.selfDemotion;
            this.selfDemotion = null;
            if (action === 'confirm') this.updatePermission(member);
            else member.permissions = previous;
        },

        async updatePermission(member) {
            const level = member.permissions;
            try {
                await reg.orgs.updateMemberPermissions(
                    this.orgSlug,
                    member.userName,
                    level
                );
                this.$notify.success('Permissions saved successfully', { summary: 'Permissions Updated' });
                // As after your own removal: who gave up the rights may no longer read the members, the parent says so
                const lostRights = this.isSelf(member) && level < ADMIN_LEVEL && !reg.isAdmin();
                if (this.isSelf(member)) this.$emit('permissions-changed');
                // Who counts as an editor, and the places that are left, can be others now
                if (!lostRights) await this.loadData();
            } catch (e) {
                // The server's state first (loadData clears the error), then why it failed
                await this.loadData();
                this.error = e.message || 'Failed to update permissions';
            }
        },

        removeMember(member) {
            this.memberToRemove = member;
            this.removeMemberDialogOpen = true;
        },

        async handleRemoveMemberDialogClose(action) {
            this.removeMemberDialogOpen = false;

            if (action !== 'confirm' || !this.memberToRemove) {
                this.memberToRemove = null;
                return;
            }

            this.removingMember = this.memberToRemove.userName;
            try {
                const removed = this.memberToRemove;
                await reg.orgs.removeOrganizationMember(this.orgSlug, removed.userName);
                if (this.isSelf(removed)) {
                    // The user who left may no longer read the members: the list is not asked for again (it would answer
                    // "Access denied" next to the success), the row goes, and the parent reads the rights again
                    this.members = this.members.filter(m => m.userName !== removed.userName);
                    this.$emit('permissions-changed');
                } else {
                    await this.loadData();
                }
                this.$notify.success('Member removed successfully', { summary: 'Member Removed' });
            } catch (e) {
                this.error = e.message || 'Failed to remove member';
            } finally {
                this.removingMember = null;
                this.memberToRemove = null;
            }
        }

    }
};
</script>

<style scoped>

table.ui.celled.table {
    margin-top: 0;
}

/* The member table: at most half the screen (and 28rem) high, scrolling inside; its header sticks to the top */
.team-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
}

.team-usage {
    color: var(--ddb-text-secondary);
}

.member-person {
    overflow-wrap: anywhere;
}

.member-detail {
    display: block;
    color: var(--ddb-text-secondary);
}

/* A phone card: the level select goes under its label, where it has the width to show the level. The selectors
   outrank the ones of the stacked cards (css/app.scss) */
@media only screen and (max-width: 575.98px) {
    .members-scroll .ui.table.stacked-table tbody > tr > td.level-cell[data-label] {
        flex-wrap: wrap;
    }

    .members-scroll .ui.table.stacked-table tbody > tr > td.level-cell[data-label] > * {
        flex: 1 1 100%;
    }
}

.members-scroll {
    margin-top: 0.5rem;
    max-height: min(28rem, 50vh);
    overflow-y: auto;
}

@media only screen and (min-width: 576px) {
    .members-scroll thead th {
        position: sticky;
        top: 0;
        z-index: 1;
        background: var(--ddb-bg-light);
    }
}

/* A phone card: Remove is its icon (named for the member by its aria-label) */
@media only screen and (max-width: 575.98px) {
    .member-remove :deep(.p-button-label) {
        display: none;
    }
}
</style>
