<template>
    <div class="branding-page page-scroll page-scroll-column">
        <LoadingSpinner v-if="reading" />

        <ResourceState v-else-if="state === 'absent'" kind="not-found" resource="page" :name="route.path" />

        <template v-else>
            <PageHeading title="Branding" description="Your name, logo and colour on the pages that you share." icon="fa-solid fa-palette"
                         class="mb-3">
                <div v-if="editing" class="d-flex gap-2">
                    <ActionButton severity="secondary" label="Discard" show-label data-discard :disabled="!dirty || held"
                                  :disabled-reason="dirty ? 'A change is being saved' : 'There are no changes'" @click="form.reset()" />
                    <ActionButton icon="fa-solid fa-check" label="Save" show-label data-save :loading="saving" :disabled="!!saveReason"
                                  :disabled-reason="saveReason" @click="save" />
                </div>
            </PageHeading>

            <PlanFeatureNotice v-if="locked" title="Your brand on every page that you share" :points="brandingPoints"
                               detail="What you get depends on the plan." />

            <MessageBox v-else-if="loadError" severity="error">
                {{ loadError }}
                <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" data-retry
                        @click="form.load()" />
            </MessageBox>

            <LoadingSpinner v-else-if="loading" />

            <template v-else>
                <MessageBox v-if="saved.plan?.trial" severity="info" class="mb-3" data-trial>
                    Shown to others after your first payment. Until then, only you see your brand, in this preview.
                </MessageBox>
                <MessageBox v-if="conflict" severity="warn" class="mb-3" data-conflict>
                    Someone changed the brand after you opened this page.
                    <button type="button" class="btn-reset branding-reload" data-reload @click="form.load()">Reload</button>
                    to see it. Your changes here are lost.
                </MessageBox>
                <MessageBox v-if="formError" severity="error" role="alert" class="mb-3">{{ formError }}</MessageBox>

                <div class="branding-columns">
                    <form class="branding-form" aria-label="Brand" novalidate @submit.prevent="save">
                        <div>
                            <label for="brand-name" class="d-block mb-1 fw-semibold">Name<span class="branding-required" aria-hidden="true"> *</span></label>
                            <!-- Read-only, not disabled, while the form is held: the field keeps the focus -->
                            <InputText id="brand-name" v-model="draft.name" :readonly="held" class="w-100" :maxlength="NAME_MAX" autocomplete="organization" required
                                       :invalid="!!errors.name" :aria-invalid="errors.name ? 'true' : undefined"
                                       :aria-describedby="errors.name ? 'brand-name-error' : 'brand-name-hint'" />
                            <FieldError id="brand-name-error" :message="errors.name" />
                            <small id="brand-name-hint" class="d-block mt-1 text-muted">Shown beside your logo, in e-mails and in link previews.</small>
                        </div>
                        <BrandFileField label="Logo" required :url="form.shownUrl('logo')" :error="errors.logo" :busy="busy"
                                        :preparing="preparing === 'logo'" :hint="saved.logoUrl && !form.shownUrl('logo') ? 'Without a logo your brand is not shown.' : LOGO_INPUT_HINT"
                                        @choose="file => form.choose('logo', file)" @remove="form.remove('logo')" />
                        <BrandFileField label="Logo for the dark theme" theme="dark" :url="form.shownUrl('logo-dark')" :error="errors['logo-dark']"
                                        :busy="busy" :preparing="preparing === 'logo-dark'" hint="Without it, the same logo is used."
                                        @choose="file => form.choose('logo-dark', file)" @remove="form.remove('logo-dark')" />
                        <BrandFileField label="Icon" noun="icon" :url="form.shownUrl('icon')" :error="errors.icon" :busy="busy"
                                        :preparing="preparing === 'icon'" hint="A square image for the browser tab."
                                        @choose="file => form.choose('icon', file)" @remove="form.remove('icon')" />
                        <BrandColorField v-model="draft.accentColor" :error="errors.accentColor" :locked="held" />
                        <!-- Enter in a field saves -->
                        <button type="submit" hidden tabindex="-1" aria-hidden="true" />
                    </form>

                    <BrandPreview :name="draft.name" :logo-url="form.shownUrl('logo')" :logo-dark-url="form.shownUrl('logo-dark')"
                                  :accent-color="draft.accentColor" :powered-by="!!saved.plan?.poweredBy" />
                </div>

                <SubdomainSection v-if="saved.baseDomain" :brand="saved" :confirm-leave="confirmLeave" @changed="onSubdomainChanged"
                                  @moved="moveTo" @busy="value => { changingAddress = value; }" />
            </template>
        </template>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * BrandingPage - /branding: the brand of the account of the signed-in user (name, logos, icon, accent colour) with its
 * preview, and the custom subdomain. A user whose plan has no branding reads here what branding is.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import ActionButton from '@/components/ActionButton.vue';
import DialogHost from '@/components/DialogHost.vue';
import FieldError from '@/components/FieldError.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import PageHeading from '@/components/PageHeading.vue';
import PlanFeatureNotice from '@/components/PlanFeatureNotice.vue';
import ResourceState from '@/components/ResourceState.vue';
import BrandColorField from './BrandColorField.vue';
import BrandFileField from './BrandFileField.vue';
import BrandPreview from './BrandPreview.vue';
import SubdomainSection from './SubdomainSection.vue';
import { NAME_MAX, useBrandForm } from './useBrandForm';
import { useDialogs } from '@/composables/useDialogs';
import { useLeaveGuard } from '@/composables/useLeaveGuard';
import { brandingPageState } from '@/libs/branding/access';
import { Features } from '@/libs/features';
import { LOGO_INPUT_HINT } from '@/libs/logoImage';
import { notify } from '@/libs/notify';
import { useAuthStore } from '@/stores/auth';
import reg from '@/libs/api/sharedRegistry';

defineOptions({ name: 'BrandingPage' });

const route = useRoute();
const auth = useAuthStore();
const dialogs = useDialogs();
const form = useBrandForm();
const { saved, draft, loading, loadError, saving, preparing, conflict, errors, formError, dirty } = form;

const reading = ref(!auth.account);
const state = computed(() => brandingPageState(!!auth.feature(Features.BRANDING), auth.account));
// The plan the brand was read with says no too: the account is read less often
const locked = computed(() => state.value === 'noBranding' || saved.value?.plan?.branding === false);
const editing = computed(() => !locked.value && !loading.value && !loadError.value);
// The custom subdomain is being changed: on the site itself the page leaves after it
const changingAddress = ref(false);
// The form takes no change that the end of a request would drop
const held = computed(() => saving.value || changingAddress.value);
const busy = computed(() => held.value || preparing.value !== null);
const brandingPoints = computed(() => {
    auth.featuresVersion;
    const domain = reg.features?.value(Features.SITE_DOMAIN);
    return [
        'Your logo, name and colour in place of ours.',
        'The same brand in invitations, e-mails and reports.',
        ...(domain ? [`Your custom subdomain, such as your-name.${domain}.`] : [])
    ];
});
const saveReason = computed(() => {
    if (conflict.value) return 'Reload the brand first';
    if (preparing.value) return 'An image is being prepared';
    if (changingAddress.value) return 'Your custom subdomain is being changed';
    return dirty.value ? '' : 'There are no changes';
});

async function save() {
    if (saveReason.value) return;
    if (await form.save()) notify.success('Brand saved', { summary: 'Branding' });
}

async function onSubdomainChanged() {
    try {
        await form.refresh();
    } catch (e) {
        console.warn('Cannot read the brand again:', e);
        await form.load();
    }
}

// The page is on its way to another address, and the user has answered for the changes that are not saved
const moving = ref(false);
const { confirmLeave } = useLeaveGuard({ isDirty: () => dirty.value && !moving.value, save: form.save, dialogs });

/** The site under this page has another address now, or none. @param {string} origin */
function moveTo(origin) {
    moving.value = true;
    window.location.assign(`${origin}/branding`);
}

watch(state, value => { if (value === 'ready') void form.load(); }, { immediate: true });

// The account is read when the page loads and after a sign-in; a read that failed is made again here
onMounted(async () => {
    if (!reading.value) return;
    await auth.refreshAccount();
    reading.value = false;
});
</script>

<style scoped>
.branding-page {
    padding-block: var(--ddb-spacing-md);
}

.branding-columns {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: start;
    gap: var(--ddb-spacing-2xl);
}

@media screen and (max-width: 991.98px) {
    .branding-columns {
        grid-template-columns: minmax(0, 1fr);
    }
}

.branding-form {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-xl);
}

.branding-required {
    color: var(--ddb-danger);
}

.branding-reload {
    font-weight: bold;
    text-decoration: underline;
}
</style>
