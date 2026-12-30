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
                        <th>When</th>
                        <th>Who</th>
                        <th>What</th>
                        <th v-if="showOrganization">Organization</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="record in records" :key="record.id">
                        <td v-bind="stackedCell('When')">{{ formatDateTime(record.at) }}</td>
                        <td v-bind="stackedCell('Who')">{{ record.actor }}</td>
                        <td v-bind="stackedCell('What')"><span>{{ activityText(record) }}</span></td>
                        <td v-if="showOrganization" v-bind="stackedCell('Organization')">{{ record.organization ?? '' }}</td>
                    </tr>
                </tbody>
            </table>
            <div v-if="older" class="activity-older">
                <Button severity="secondary" label="Show older" :loading="reading" :disabled="reading" @click="read" />
            </div>
        </template>
    </div>
</template>

<script setup>
/**
 * ActivityList - the activity log of the account, or of one organization (`org`), newest first, a page at a time.
 */
import { onMounted, ref } from 'vue';
import Button from 'primevue/button';
import MessageBox from '@/components/MessageBox.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import reg from '@/libs/api/sharedRegistry';
import { formatDateTime } from '@/libs/format';
import { stackedCell } from '@/libs/responsiveColumns';
import { activityText } from '@/libs/team/activity';

defineOptions({ name: 'ActivityList' });

const PAGE = 50;

const props = defineProps({
    org: { type: String, default: '' },
    showOrganization: { type: Boolean, default: true }
});

const records = ref(/** @type {import('@/libs/team/activity').ActivityRecord[]|null} */ (null));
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
.activity-empty,
.activity-older {
    text-align: center;
}
</style>
