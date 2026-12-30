<template>
    <table class="ui table stacked-table people-table">
        <thead>
            <tr>
                <th>Person</th>
                <th>Organizations</th>
                <th>Actions</th>
            </tr>
        </thead>
        <tbody>
            <tr v-for="person in people" :key="person.key" :data-person="person.userName ?? person.email">
                <td v-bind="stackedCell()">
                    <div class="person">
                        <strong class="person-name">{{ person.userName ?? person.email }}</strong>
                        <Tag v-if="person.isOwner" severity="secondary" value="Owner" />
                        <Tag v-else-if="!person.userName" severity="secondary" value="Invited" />
                        <span v-if="person.userName && person.email" class="person-email">{{ person.email }}</span>
                    </div>
                </td>
                <!-- No label on a phone card: the controls need its whole width -->
                <td v-bind="stackedCell()">
                    <span v-if="person.isOwner">All your organizations</span>
                    <ul v-else class="access">
                        <li v-for="membership in person.organizations" :key="membership.slug" class="membership">
                            <span class="membership-organization">{{ membership.name || membership.slug }}</span>
                            <div class="membership-controls">
                                <Select :model-value="membership.permissions" :options="optionsOf(person)" option-label="label" option-value="value"
                                        option-disabled="disabled" class="membership-level" :disabled="busy"
                                        :aria-label="`Permissions of ${person.userName} in ${membership.name || membership.slug}`"
                                        @update:model-value="value => value !== membership.permissions && $emit('change-level', person, membership, value)" />
                                <Button severity="danger" text size="small" label="Remove" :disabled="busy"
                                        :aria-label="`Remove ${person.userName} from ${membership.name || membership.slug}`"
                                        data-remove @click="$emit('remove', person, membership)" />
                            </div>
                        </li>
                        <li v-for="invitation in person.invitations" :key="invitation.id">
                            <InvitationLine :invitation="invitation" :options="optionsOf(person)" :busy="busy || invitationBusy !== null" show-organization
                                            @change-level="value => $emit('change-invitation', invitation, value)"
                                            @send-again="$emit('send-again', invitation)" @cancel="$emit('cancel-invitation', invitation)" />
                        </li>
                    </ul>
                </td>
                <td>
                    <Button v-if="!person.isOwner && person.userName && person.organizations.length" severity="danger" outlined size="small"
                            icon="fa-solid fa-user-minus" label="Remove from all" :disabled="busy"
                            :aria-label="`Remove ${person.userName} from all organizations`" data-remove-all @click="$emit('remove-all', person)" />
                </td>
            </tr>
        </tbody>
    </table>
</template>

<script setup>
/**
 * PeopleList - each person of the account once, with the level in each organization and the open invitations.
 */
import Button from 'primevue/button';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import InvitationLine from './InvitationLine.vue';
import { stackedCell } from '@/libs/responsiveColumns';
import { levelOptions } from '@/libs/team/limits';
import { highestLevel } from '@/libs/team/people';

defineOptions({ name: 'PeopleList' });

const props = defineProps({
    /** Persons (libs/team/people.js) */
    people: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Person[]>} */ (Array), required: true },
    limits: { type: /** @type {import('vue').PropType<import('@/libs/team/limits').Limits>} */ (Object), default: null },
    /** A request on a member runs */
    busy: { type: Boolean, default: false },
    invitationBusy: { type: String, default: null }
});
defineEmits(['change-level', 'remove', 'remove-all', 'change-invitation', 'send-again', 'cancel-invitation']);

const optionsOf = person => levelOptions(props.limits, [highestLevel(person)]);
</script>

<style scoped>
.person {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-sm);
    overflow-wrap: anywhere;
}

.person-email {
    flex-basis: 100%;
    color: var(--ddb-text-muted);
}

.access {
    width: 100%;
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
    min-width: 0;
}

.membership {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
}

/* The controls of the rows line up under one another */
.membership-organization {
    flex: 0 1 18rem;
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
}

.membership-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.membership-level {
    min-width: 11rem;
}
</style>
