<template>
    <div class="sites-page page-scroll page-scroll-column">
        <PageHeading title="Sites" description="The custom subdomains of customers. You get an e-mail for each new name." icon="fa-solid fa-globe"
                     class="mb-3" />

        <MessageBox v-if="actionError" severity="error" role="alert" closable @close="actionError = ''">{{ actionError }}</MessageBox>

        <MessageBox v-if="loadError" severity="error">
            {{ loadError }}
            <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" data-retry @click="load" />
        </MessageBox>
        <LoadingSpinner v-else-if="!sites" />
        <EmptyState v-else-if="sites.length === 0" title="No site yet">
            <p>A customer whose plan has a custom subdomain sets its name on the Branding page.</p>
        </EmptyState>
        <template v-else>
            <table class="ui table stacked-table">
                <thead>
                    <tr>
                        <th scope="col">Address</th>
                        <th scope="col">Customer</th>
                        <th scope="col">State</th>
                        <th scope="col">Last change</th>
                        <th scope="col"><span class="visually-hidden">Actions</span></th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="site in sites" :key="site.id" :data-site="site.name">
                        <td data-label="Address"><a :href="site.address" target="_blank" rel="noopener">{{ hostOf(site.address) }}</a></td>
                        <td data-label="Customer"><span><strong>{{ site.brandName }}</strong>, {{ site.customer }}</span></td>
                        <td data-label="State">
                            <span><Tag :severity="stateOf(site).severity" :icon="stateOf(site).icon" :value="stateOf(site).label" /></span>
                        </td>
                        <td data-label="Last change">{{ formatDayMonth(site.changedAt) }}</td>
                        <td class="sites-actions">
                            <Button v-if="site.state === 'stopped'" severity="secondary" text size="small" icon="fa-solid fa-play" label="Start"
                                    :aria-label="`Start ${hostOf(site.address)}`" :loading="busy === site.id" :disabled="!!busy" @click="setStopped(site, false)" />
                            <Button v-else severity="danger" text size="small" icon="fa-solid fa-ban" label="Stop"
                                    :aria-label="`Stop ${hostOf(site.address)}`" :loading="busy === site.id" :disabled="!!busy" @click="stop(site)" />
                        </td>
                    </tr>
                </tbody>
            </table>
            <p class="sites-note">A stopped site answers "not found". The customer keeps the data and the main address.</p>
        </template>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * SitesPage - /admin/sites: the custom subdomains of the customers, each with its state, which an administrator stops and
 * starts. A stop asks first: the site is closed to everybody.
 */
import { onMounted, ref, shallowRef } from 'vue';
import Button from 'primevue/button';
import Tag from 'primevue/tag';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import PageHeading from '@/components/PageHeading.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import { hostOf } from '@/libs/branding/site';
import { formatDayMonth } from '@/libs/format';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { escapeHtml } from '@/libs/sanitize';
import reg from '@/libs/api/sharedRegistry';

defineOptions({ name: 'SitesPage' });

const STATES = {
    active: { label: 'Open', icon: 'fa-solid fa-circle-check', severity: 'success' },
    noRight: { label: 'Leads to the main address', icon: 'fa-solid fa-arrow-right', severity: 'secondary' },
    stopped: { label: 'Stopped', icon: 'fa-solid fa-ban', severity: 'danger' }
};
const stateOf = site => STATES[site.state] ?? { label: site.state, icon: 'fa-solid fa-circle-question', severity: 'secondary' };

const dialogs = useDialogs();
const confirm = useConfirm(dialogs);

const sites = shallowRef(/** @type {any[]|null} */ (null));
const loadError = ref('');
const actionError = ref('');
// The id of the site that is being stopped or started
const busy = ref('');

/** Reads the list; the one on the screen stays while it is read again. */
async function load() {
    loadError.value = '';
    try {
        sites.value = await reg.sys.sites();
    } catch (e) {
        sites.value = null;
        loadError.value = formMessageOf(e, 'The sites cannot be read');
    }
}

async function setStopped(site, stopped) {
    if (busy.value) return;
    busy.value = site.id;
    actionError.value = '';
    try {
        await reg.sys.setSiteStopped(site.id, stopped);
    } catch (e) {
        actionError.value = formMessageOf(e, 'The site was not changed');
    }
    await load();
    busy.value = '';
}

async function stop(site) {
    const host = escapeHtml(hostOf(site.address));
    const confirmed = await confirm({
        title: 'Stop the site',
        message: `Stop <strong>${host}</strong>? It answers "not found" to everybody until you start it again.`
            + ' The customer keeps the data and the main address.',
        confirmText: 'Stop the site',
        danger: true
    });
    if (confirmed) await setStopped(site, true);
}

onMounted(load);
</script>

<style scoped>
.sites-page {
    padding-block: var(--ddb-spacing-md);
}

.sites-actions {
    text-align: end;
}

.sites-note {
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}
</style>
