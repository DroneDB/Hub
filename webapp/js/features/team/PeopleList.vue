<template>
    <table class="ui table people-table">
        <thead>
            <tr>
                <th>Person</th>
                <th>Organizations and level</th>
                <th>Counts as</th>
                <th><span class="visually-hidden">Actions</span></th>
            </tr>
        </thead>
        <tbody>
            <tr v-for="person in people" :key="person.key" :data-person="person.userName">
                <td class="person">
                    <strong>{{ person.userName }}</strong> <span v-if="person.isOwner" class="person-you">(you)</span>
                    <span v-if="person.email" class="person-email">{{ person.email }}</span>
                </td>
                <td class="person-access">
                    <span v-if="person.isOwner">All organizations, owner</span>
                    <ul v-else class="access">
                        <li v-for="membership in person.organizations" :key="membership.slug">
                            <Tag severity="secondary" class="access-tag">
                                <strong>{{ membership.name || membership.slug }}</strong>
                                <span>{{ permissionLevelName(membership.permissions) }}</span>
                            </Tag>
                        </li>
                    </ul>
                </td>
                <td class="person-counts">
                    <Tag :severity="isEditor(person) ? 'info' : 'secondary'" :value="isEditor(person) ? 'Editor' : 'Viewer'" />
                </td>
                <td class="person-action">
                    <!-- On a phone only the three dots, named for the person -->
                    <Button v-if="!person.isOwner" severity="secondary" outlined size="small" class="person-manage"
                            icon="fa-solid fa-ellipsis-vertical" label="Manage" :aria-label="`Manage ${person.userName}`" data-manage
                            @click="$emit('manage', person)" />
                </td>
            </tr>
        </tbody>
    </table>
</template>

<script setup>
/**
 * PeopleList - each member of the account once: the level in each organization, what the person counts as, and Manage.
 */
import Button from 'primevue/button';
import Tag from 'primevue/tag';
import { permissionLevelName, READ_ONLY_LEVEL } from '@/libs/datasetPermissions';
import { highestLevel } from '@/libs/team/people';

defineOptions({ name: 'PeopleList' });

defineProps({
    /** The persons who are members (libs/team/people.js) */
    people: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Person[]>} */ (Array), required: true }
});
defineEmits(['manage']);

/** @param {import('@/libs/team/people').Person} person */
const isEditor = person => (highestLevel(person) ?? READ_ONLY_LEVEL) > READ_ONLY_LEVEL;
</script>

<style scoped>
.person {
    overflow-wrap: anywhere;
}

.person-you,
.person-email {
    color: var(--ddb-text-secondary);
}

.person-email {
    display: block;
    font-size: var(--ddb-font-size-sm);
}

.access {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ddb-spacing-xs);
    list-style: none;
    margin: 0;
    padding: 0;
}

.access-tag :deep(span) {
    font-weight: 400;
}

.access-tag {
    flex-wrap: wrap;
    text-align: left;
}

.access-tag strong {
    margin-right: var(--ddb-spacing-xs);
}

.person-action {
    text-align: right;
}

.person-manage :deep(.p-button-icon) {
    display: none;
}

/* A phone: a row is the person with their organizations, then what they count as and the menu */
@media only screen and (max-width: 575.98px) {
    .people-table {
        display: block;
        border: 0;
    }

    .people-table thead {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
    }

    .people-table tbody {
        display: block;
    }

    .people-table tr {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto 2.5rem;
        grid-template-areas: "person counts action" "access access access";
        align-items: center;
        column-gap: var(--ddb-spacing-sm);
        padding: var(--ddb-spacing-sm) 0;
        border-bottom: var(--ddb-border-width) solid var(--ddb-border-light);
    }

    .people-table td {
        border: 0;
        padding: 0;
    }

    .person {
        grid-area: person;
    }

    .person-access {
        grid-area: access;
        padding-top: var(--ddb-spacing-xs);
    }

    .person-counts {
        grid-area: counts;
    }

    .person-action {
        grid-area: action;
    }

    .person-manage :deep(.p-button-icon) {
        display: inline;
        margin: 0;
    }

    .person-manage :deep(.p-button-label) {
        display: none;
    }
}
</style>
