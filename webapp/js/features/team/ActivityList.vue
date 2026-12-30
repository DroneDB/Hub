<template>
    <div class="activity">
        <MessageBox v-if="error" severity="error">
            {{ error }}
            <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" @click="read" />
        </MessageBox>
        <LoadingSpinner v-else-if="records === null" />
        <p v-else-if="records.length === 0" class="activity-empty">No activity yet.</p>
        <template v-else>
            <table class="ui table stacked-table">
                <thead>
                    <tr>
                        <th>Time</th>
                        <th>Who</th>
                        <th>What</th>
                        <th v-if="showOrganization">Organization</th>
                        <th>Details</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="row in rows" :key="row.id">
                        <td v-bind="stackedCell('Time')" class="activity-time">{{ formatDayMonth(row.at, { time: true }) }}</td>
                        <td v-bind="stackedCell('Who')"><strong>{{ row.actor }}</strong></td>
                        <td v-bind="stackedCell('What')"><span>{{ row.text }} <strong v-if="row.subject">{{ row.subject }}</strong></span></td>
                        <!-- No label on a phone card: "Organization" does not fit beside a name, which says it itself -->
                        <td v-if="showOrganization" v-bind="stackedCell()">
                            {{ organizationNames[row.organization] ?? row.organization ?? '' }}
                        </td>
                        <td v-bind="stackedCell('Details')">{{ row.details }}</td>
                    </tr>
                </tbody>
            </table>
            <div class="activity-footer">
                <Button v-if="older" severity="secondary" outlined label="Show older" :loading="reading" :disabled="reading" @click="read" />
                <small>Records are kept for 24 months.</small>
            </div>
        </template>
    </div>
</template>

<script setup>
/**
 * ActivityList - the activity log of the account, or of one organization (`org`), newest first, a page at a time.
 */
import { computed, onMounted, ref } from 'vue';
import Button from 'primevue/button';
import MessageBox from '@/components/MessageBox.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import reg from '@/libs/api/sharedRegistry';
import { formatDayMonth } from '@/libs/format';
import { stackedCell } from '@/libs/responsiveColumns';
import { activityParts } from '@/libs/team/activity';

defineOptions({ name: 'ActivityList' });

const PAGE = 50;

const props = defineProps({
    org: { type: String, default: '' },
    showOrganization: { type: Boolean, default: true },
    /** The names of the organizations by slug, which is what a record gives */
    organizationNames: { type: /** @type {import('vue').PropType<Record<string, string>>} */ (Object), default: () => ({}) }
});

const records = ref(/** @type {import('@/libs/team/activity').ActivityRecord[]|null} */ (null));
const rows = computed(() => (records.value ?? []).map(record => ({ ...record, ...activityParts(record) })));
const older = ref(false);
const reading = ref(false);
const error = ref('');

async function read() {
    if (reading.value) return;
    reading.value = true;
    error.value = '';
    try {
        const before = records.value?.at(-1)?.id;
        const page = await reg.team.getActivity({ org: props.org || undefined, before, limit: PAGE });
        records.value = [...(records.value ?? []), ...page];
        older.value = page.length === PAGE;
    } catch (e) {
        error.value = e.message || 'Cannot read the activity';
    } finally {
        reading.value = false;
    }
}

onMounted(read);
</script>

<style scoped>
.activity-empty {
    text-align: center;
}

.activity-time {
    color: var(--ddb-text-secondary);
}

.activity-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-md);
}

.activity-footer small {
    color: var(--ddb-text-secondary);
}
</style>
