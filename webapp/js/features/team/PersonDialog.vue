<template>
    <Window id="personDialog" :title="person.userName" modal size-class="dialog-lg" fixed-size close-button cancel-label="Close"
            @close="$emit('close')">
        <p class="person-summary">{{ person.email ? `${person.email}. ` : '' }}Counts as {{ countsAs }}.</p>
        <MessageBox v-if="error" severity="error" role="alert" class="mb-3">{{ error }}</MessageBox>
        <table class="ui table stacked-table">
            <thead>
                <tr>
                    <th>Organization</th>
                    <th>Level</th>
                    <th><span class="visually-hidden">Actions</span></th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="membership in person.organizations" :key="membership.slug">
                    <td v-bind="stackedCell()"><strong>{{ membership.name || membership.slug }}</strong></td>
                    <td v-bind="stackedCell('Level')">
                        <Select :model-value="membership.permissions" :options="options" option-label="label" option-value="value"
                                option-disabled="disabled" class="w-100" :disabled="busy"
                                :aria-label="`Level in ${membership.name || membership.slug}`"
                                @update:model-value="value => value !== membership.permissions && $emit('change-level', membership, value)" />
                    </td>
                    <td v-bind="stackedCell()">
                        <Button severity="danger" text size="small" icon="fa-solid fa-trash" label="Remove" :disabled="busy"
                                :aria-label="`Remove from ${membership.name || membership.slug}`" data-remove
                                @click="$emit('remove', membership)" />
                    </td>
                </tr>
            </tbody>
        </table>
        <div class="person-actions">
            <ActionButton v-if="canAdd" severity="secondary" outlined size="small" icon="fa-solid fa-plus"
                          label="Add to another organization" show-label :disabled="!!addBlocked" :disabled-reason="addBlocked" data-add
                          @click="$emit('add')" />
            <Button severity="danger" text size="small" icon="fa-solid fa-user-minus" label="Remove from all organizations"
                    class="person-remove-all" :disabled="busy" data-remove-all @click="$emit('remove-all')" />
        </div>
    </Window>
</template>

<script setup>
/**
 * PersonDialog - one member of the account: the level in each organization, and the removal from one or from all. The
 * parent sends the requests and passes the person as it is now.
 */
import { computed } from 'vue';
import Button from 'primevue/button';
import Select from 'primevue/select';
import ActionButton from '@/components/ActionButton.vue';
import MessageBox from '@/components/MessageBox.vue';
import Window from '@/components/HubWindow.vue';
import { READ_ONLY_LEVEL } from '@/libs/datasetPermissions';
import { stackedCell } from '@/libs/responsiveColumns';
import { highestLevel } from '@/libs/team/people';

defineOptions({ name: 'PersonDialog' });

const props = defineProps({
    person: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Person>} */ (Object), required: true },
    options: { type: Array, default: () => [] },
    busy: { type: Boolean, default: false },
    error: { type: String, default: '' },
    /** The person has an address, and there is an organization they are not in */
    canAdd: { type: Boolean, default: false },
    /** Why nobody can be invited now */
    addBlocked: { type: String, default: '' }
});
defineEmits(['close', 'change-level', 'remove', 'remove-all', 'add']);

const countsAs = computed(() => ((highestLevel(props.person) ?? READ_ONLY_LEVEL) > READ_ONLY_LEVEL ? 'an editor' : 'a viewer'));
</script>

<style scoped>
.person-summary {
    margin-top: 0;
    color: var(--ddb-text-secondary);
    overflow-wrap: anywhere;
}

.person-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
}

.person-remove-all {
    margin-left: auto;
}
</style>
