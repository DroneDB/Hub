<template>
    <div class="invitation-line">
        <div class="invitation-facts">
            <span v-if="showAddress" class="invitation-address">{{ invitation.email }}</span>
            <span v-if="showOrganization" class="invitation-organization">{{ invitation.organization.name || invitation.organization.slug }}</span>
            <span class="invitation-state" :class="{ attention: status.attention }">{{ status.text }}</span>
            <small class="invitation-sender">Invited by {{ invitation.invitedBy }} on {{ formatDate(invitation.createdAt) }}</small>
        </div>
        <div class="invitation-controls">
            <Select v-if="editable" :model-value="invitation.permissions" :options="options" option-label="label" option-value="value"
                    option-disabled="disabled" class="invitation-level" :disabled="busy" :aria-label="`Permissions of ${subject}`"
                    @update:model-value="value => value !== invitation.permissions && $emit('change-level', value)" />
            <span v-else class="invitation-level-name">{{ permissionLevelName(invitation.permissions) }}</span>
            <template v-if="editable">
                <ActionButton severity="secondary" outlined size="small" icon="fa-solid fa-paper-plane" label="Send again" show-label
                              :disabled="busy || !!blocked" :disabled-reason="blocked" data-send-again @click="$emit('send-again')" />
                <Button severity="secondary" text size="small" label="Cancel" :disabled="busy" :aria-label="`Cancel the invitation of ${subject}`"
                        data-cancel-invitation @click="$emit('cancel')" />
            </template>
        </div>
    </div>
</template>

<script setup>
/**
 * InvitationLine - one invitation of an address to an organization: its state, its sender and date, and Change level,
 * Send again and Cancel. The parent sends the requests (features/team/useInvitationActions.js).
 */
import { computed } from 'vue';
import Button from 'primevue/button';
import Select from 'primevue/select';
import ActionButton from '@/components/ActionButton.vue';
import { useNow } from '@/composables/useTimers';
import { formatDate } from '@/libs/format';
import { permissionLevelName } from '@/libs/datasetPermissions';
import { invitationStatus, sendAgainBlock } from '@/libs/team/invitations';

defineOptions({ name: 'InvitationLine' });

const props = defineProps({
    invitation: { type: Object, required: true },
    /** The options of the level select (libs/team/limits.js levelOptions) */
    options: { type: Array, default: () => [] },
    /** A request of this invitation runs */
    busy: { type: Boolean, default: false },
    showAddress: { type: Boolean, default: false },
    showOrganization: { type: Boolean, default: false },
    /** Whether the user may change, send and cancel it */
    editable: { type: Boolean, default: true }
});
defineEmits(['change-level', 'send-again', 'cancel']);

const now = useNow();
const status = computed(() => invitationStatus(/** @type {any} */ (props.invitation)));
const blocked = computed(() => sendAgainBlock(/** @type {any} */ (props.invitation), now.value));
const subject = computed(() => {
    const { email, organization } = /** @type {any} */ (props.invitation);
    return `${email} in ${organization.name || organization.slug}`;
});
</script>

<style scoped>
.invitation-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    min-width: 0;
}

.invitation-facts {
    flex: 0 1 18rem;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
}

.invitation-address,
.invitation-organization {
    font-weight: 600;
}

.invitation-state.attention {
    color: var(--ddb-warning-text);
}

.invitation-sender {
    color: var(--ddb-text-muted);
}

.invitation-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.invitation-level {
    min-width: 11rem;
}
</style>
