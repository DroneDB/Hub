<template>
    <table class="ui table stacked-table invitation-table">
        <thead>
            <tr>
                <th>E-mail</th>
                <th>Organization</th>
                <th>Level</th>
                <th>State</th>
                <th><span class="visually-hidden">Actions</span></th>
            </tr>
        </thead>
        <tbody v-for="group in groups" :key="group.key">
            <tr v-for="(invitation, index) in group.invitations" :key="invitation.id" data-invitation>
                <td v-bind="stackedCell()">
                    <!-- One address for its invitations: the later rows keep it for a screen reader -->
                    <strong :class="{ 'visually-hidden': index > 0 }">{{ invitation.email }}</strong>
                    <small class="invitation-sender">Sent by {{ invitation.invitedBy }} on {{ formatDayMonth(invitation.createdAt) }}</small>
                </td>
                <td v-bind="stackedCell()">
                    <Tag severity="secondary" :value="invitation.organization.name || invitation.organization.slug" />
                </td>
                <td v-bind="stackedCell('Level')">
                    <InvitationLevel :invitation="invitation" :options="optionsOf(invitation)" :busy="busy"
                                     @change-level="value => $emit('change-level', invitation, value)" />
                </td>
                <td v-bind="stackedCell('State')">
                    <InvitationState :invitation="invitation" />
                </td>
                <td v-bind="stackedCell()">
                    <InvitationButtons :invitation="invitation" :busy="busy" @send-again="$emit('send-again', invitation)"
                                       @cancel="$emit('cancel', invitation)" />
                </td>
            </tr>
        </tbody>
    </table>
</template>

<script setup>
/** InvitationTable - the open and ended invitations of the account, those of one address together. */
import { computed } from 'vue';
import Tag from 'primevue/tag';
import InvitationButtons from './InvitationButtons.vue';
import InvitationLevel from './InvitationLevel.vue';
import InvitationState from './InvitationState.vue';
import { formatDayMonth } from '@/libs/format';
import { stackedCell } from '@/libs/responsiveColumns';
import { addressKey } from '@/libs/team/people';

defineOptions({ name: 'InvitationTable' });

const props = defineProps({
    invitations: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Invitation[]>} */ (Array), required: true },
    /** The level options of one invitation */
    optionsOf: { type: Function, required: true },
    busy: { type: Boolean, default: false }
});
defineEmits(['change-level', 'send-again', 'cancel']);

// The invitations of an address one after the other, in the order the addresses first appear
const groups = computed(() => {
    /** @type {Map<string, { key: string, invitations: import('@/libs/team/people').Invitation[] }>} */
    const byAddress = new Map();
    for (const invitation of props.invitations) {
        const key = addressKey(invitation.email);
        if (!byAddress.has(key)) byAddress.set(key, { key, invitations: [] });
        byAddress.get(key).invitations.push(invitation);
    }
    return [...byAddress.values()];
});
</script>

<style scoped>
.invitation-sender {
    display: block;
    color: var(--ddb-text-secondary);
}

/* The rows of one address are one block */
@media only screen and (min-width: 576px) {
    .invitation-table tr + tr > td {
        border-top: 0;
    }
}
</style>
