<template>
    <section class="brand-subdomain" aria-labelledby="brand-subdomain-title">
        <h2 id="brand-subdomain-title">Your custom subdomain</h2>
        <form novalidate @submit.prevent="submit">
            <label for="brand-subdomain-name" class="d-block mb-1 fw-semibold">Address of your site</label>
            <div class="d-flex flex-wrap align-items-center gap-2">
                <InputGroup class="brand-subdomain-group">
                    <InputText id="brand-subdomain-name" v-model="name" placeholder="your-name" autocomplete="off" autocapitalize="none"
                               spellcheck="false" maxlength="63" :disabled="!!blocked" :invalid="!!error" :aria-invalid="error ? 'true' : undefined"
                               :aria-describedby="describedBy" />
                    <InputGroupAddon>.{{ baseDomain }}</InputGroupAddon>
                </InputGroup>
                <template v-if="current">
                    <ActionButton type="submit" severity="secondary" outlined label="Change" show-label :loading="busy === 'set'"
                                  :disabled="!!changeReason" :disabled-reason="changeReason" />
                    <Button severity="danger" text label="Remove" aria-label="Remove your custom subdomain" :loading="busy === 'remove'"
                            :disabled="!!busy" @click="removeName" />
                </template>
                <ActionButton v-else-if="!blocked" type="submit" severity="secondary" outlined label="Save name" show-label
                              :loading="busy === 'set'" />
            </div>
            <FieldError id="brand-subdomain-error" :message="error" />
        </form>

        <p v-if="blocked" id="brand-subdomain-blocked" class="mt-1 mb-0 text-muted" data-blocked>
            {{ blocked }} <PlansLink v-if="!brand.plan?.subdomain" />
        </p>

        <p v-if="current" class="brand-subdomain-state mt-2 mb-0" :data-state="current.state">
            <template v-if="current.state === 'active'">
                <i class="fa-solid fa-circle-check text-success" aria-hidden="true" />
                Your site is open at <a :href="current.address" target="_blank" rel="noopener">{{ host }}</a>. New share links use this address.
            </template>
            <template v-else-if="current.state === 'stopped'">
                <i class="fa-solid fa-circle-pause text-warning" aria-hidden="true" />
                An administrator of the server stopped your site at {{ host }}.
            </template>
            <template v-else>
                <i class="fa-solid fa-circle-info" aria-hidden="true" />
                Your plan does not include a custom subdomain now: {{ host }} sends its visitors to the main address.
            </template>
        </p>

        <DialogHost :dialogs="dialogs" />
    </section>
</template>

<script setup>
/**
 * SubdomainSection - the custom subdomain of the brand: set, change and remove. A change or a removal asks first: every
 * address with the old name stops at once, and there is no redirect. It acts at once, not with Save, and `changed` asks
 * the page to read the brand again. On the site itself the address of this page stops too: the page is asked first about
 * changes that are not saved (`confirmLeave`), and `moved` names the origin where it goes on.
 */
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import InputGroup from 'primevue/inputgroup';
import InputGroupAddon from 'primevue/inputgroupaddon';
import ActionButton from '@/components/ActionButton.vue';
import DialogHost from '@/components/DialogHost.vue';
import FieldError from '@/components/FieldError.vue';
import PlansLink from '@/components/PlansLink.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import { subdomainProblem } from '@/libs/branding/subdomain';
import { currentSite, hostOf, mainAddress } from '@/libs/branding/site';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import { escapeHtml } from '@/libs/sanitize';
import reg from '@/libs/api/sharedRegistry';

defineOptions({ name: 'SubdomainSection' });

const props = defineProps({
    /** The brand as the Registry has it (GET /brand) */
    brand: { type: Object, required: true },
    /** Asks about the changes of the page that are not saved; resolves to whether the page may go */
    confirmLeave: { type: Function, required: true }
});
const emit = defineEmits({
    changed: null,
    moved: origin => typeof origin === 'string',
    /** Whether a change runs, or has the page on its way to another address */
    busy: value => typeof value === 'boolean'
});

const dialogs = useDialogs();
const confirm = useConfirm(dialogs);

const baseDomain = computed(() => props.brand.baseDomain);
const current = computed(() => props.brand.subdomain);
const host = computed(() => `${current.value?.name}.${baseDomain.value}`);
const name = ref('');
const error = ref('');
const busy = ref(/** @type {''|'set'|'remove'} */ (''));

watch(() => current.value?.name, saved => { name.value = saved ?? ''; }, { immediate: true });
watch(name, () => { error.value = ''; });
// At once: what the page takes meanwhile would be lost with it
watch(busy, kind => emit('busy', !!kind), { flush: 'sync' });

/** Why no name can be set or changed now; '' when it can. */
const blocked = computed(() => {
    const { plan, name: brandName, logoUrl } = props.brand;
    if (!plan?.subdomain) return current.value ? '' : 'Your plan does not include a custom subdomain.';
    if (plan.trial) return 'Available after your first payment.';
    return brandName && logoUrl ? '' : 'Save a name and a logo first.';
});
const describedBy = computed(() => (error.value ? 'brand-subdomain-error' : blocked.value ? 'brand-subdomain-blocked' : undefined));

const typed = computed(() => name.value.trim().toLowerCase());
const changeReason = computed(() => {
    if (blocked.value) return blocked.value;
    if (!current.value?.name || !props.brand.plan?.subdomain) return 'Your plan does not include a custom subdomain.';
    if (busy.value) return 'The name is being saved.';
    return typed.value === current.value.name ? 'Type the new name.' : '';
});

/**
 * The question of a change or a removal.
 * @param {string} change  HTML: what changes
 * @param {string} next  the host where the page goes on when it is on the site now
 */
function question(change, next) {
    // The main address keeps working
    const main = mainAddress();
    return {
        message: `<p><strong>${change}</strong></p>${main ? `<p>Links to ${escapeHtml(hostOf(main))} continue to work.</p>` : ''}`
            // A session is for one host
            + (currentSite() && next ? `<p>This page then opens at ${escapeHtml(next)}, where you must sign in again.</p>` : ''),
        warningTitle: 'All addresses with the old name stop at once:',
        warningMessage: 'share links that you sent, open invitations, and connections from QGIS and other programs.',
        cancelText: `Keep ${current.value.name}`,
        danger: true
    };
}

/** Asks what a change or a removal needs. @param {object} options  of useConfirm @returns {Promise<boolean>} */
async function agreed(options) {
    if (currentSite() && !(await props.confirmLeave())) return false;
    return confirm(options);
}

/**
 * Where the page goes on when it is on a site whose name has just changed or gone, '' when it stays.
 * @param {any} answer  the brand after the change, nothing after a removal
 */
function nextOrigin(answer) {
    if (!currentSite()) return '';
    const site = answer?.subdomain;
    return (site?.state === 'active' && site.address) || mainAddress();
}

/** @param {'set'|'remove'} kind @param {() => Promise<unknown>} request */
async function write(kind, request) {
    busy.value = kind;
    error.value = '';
    let origin = '';
    try {
        origin = nextOrigin(await request());
        if (origin) emit('moved', origin);
        else emit('changed');
    } catch (e) {
        if (e.status === 409 && e.code === 'brandIncomplete') error.value = 'Save a name and a logo first.';
        else if (e.status === 409) error.value = 'This name is not available. Try another one.';
        else error.value = fieldErrorsOf(e, {}, ['name']).name ?? formMessageOf(e, 'The name was not saved');
    } finally {
        // On its way elsewhere the page takes no other change: this address does not answer any more
        if (!origin) busy.value = '';
    }
}

async function submit() {
    if (busy.value || blocked.value) return;
    const next = typed.value;
    if (current.value && next === current.value.name) return;
    const problem = subdomainProblem(next);
    if (problem) {
        error.value = problem;
        return;
    }
    if (current.value) {
        const nextHost = `${next}.${baseDomain.value}`;
        const confirmed = await agreed({
            ...question(`${escapeHtml(host.value)} &rarr; ${escapeHtml(nextHost)}`, nextHost),
            title: `Change ${host.value}?`,
            confirmText: 'Change the name'
        });
        if (!confirmed) return;
    }
    await write('set', () => reg.brand.setSubdomain(next));
}

async function removeName() {
    const confirmed = await agreed({
        ...question(escapeHtml(host.value), hostOf(mainAddress())), title: `Remove ${host.value}?`, confirmText: 'Remove the name'
    });
    if (confirmed) await write('remove', () => reg.brand.removeSubdomain());
}
</script>

<style scoped>
.brand-subdomain {
    margin-top: var(--ddb-spacing-lg);
    padding-top: var(--ddb-spacing-xl);
    border-top: var(--ddb-border-width) solid var(--ddb-border);
}

.brand-subdomain-group {
    flex: 1 1 15rem;
    max-width: 24rem;
    min-width: 0;
}

.brand-subdomain-group :deep(.p-inputtext) {
    min-width: 0;
}

.brand-subdomain-state {
    overflow-wrap: anywhere;
}
</style>
