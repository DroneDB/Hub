<template>
    <section class="resource-state" :class="`resource-state-${shownKind}`" :aria-labelledby="headingId">
        <i class="resource-state-icon" :class="icon" />
        <h1 :id="headingId">{{ heading }}</h1>
        <p class="resource-state-text">{{ text }}</p>
        <!-- A busy dataset: what runs, and how far it is -->
        <p v-if="shownKind === LoadErrorKind.BUSY && busy" class="resource-state-progress" role="status">
            <i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> {{ busyLabel(busy) }}
        </p>
        <div class="resource-state-actions">
            <!-- Embedded in another site (an iframe without the session cookie): the links open a new tab.
                 The capture listener runs before the link's own, which leaves a prevented click alone -->
            <RouterLink v-for="(link, i) in links" :key="link.label" :to="link.to"
                        :target="embed ? '_blank' : undefined" :rel="embed ? 'noopener' : undefined"
                        class="resource-state-action" :class="{ primary: i === 0 }"
                        @click.capture.left.exact="link.open?.($event)">
                <i :class="link.icon" /> {{ link.label }}
            </RouterLink>
            <!-- The page's own actions on what it shows (a busy dataset: cancel its task) -->
            <button v-for="action in actions" :key="action.label" type="button" class="resource-state-action"
                    :disabled="action.disabled" @click="action.run()">
                <i :class="action.icon" aria-hidden="true" /> {{ action.label }}
            </button>
            <button v-if="signedInHere" type="button" class="resource-state-action" @click="signInAsAnotherUser($router)">
                <i class="fa-solid fa-right-to-bracket" /> Sign in as another user
            </button>
            <button v-if="canGoBack" type="button" class="resource-state-action" @click="goBack">
                <i class="fa-solid fa-arrow-left" /> Back
            </button>
        </div>
    </section>
</template>

<script setup>
/**
 * ResourceState - the one page state of a primary resource that cannot be shown:
 * not found, no access, sign in, invalid link, and a dataset that is busy (an import or a rescan runs). It replaces the page's content (the dataset
 * table of an organization, the panels of a dataset, a viewer), names what was asked for, says
 * why in plain words, and gives the ways out (SPA links): the page's own back target, Sign in
 * (back to this page afterwards; the way out of a visitor without a session, who has no
 * Organizations to go to), the user's datasets, home (homeLocation), and Back. Embedded (?embed=1 or an
 * iframe), the links open a new tab and the actions that would act in the frame are left out.
 *
 *   <ResourceState v-if="loadKind" :kind="loadKind" resource="dataset" :name="$route.params.ds" />
 *
 * The kind comes from loadErrorKind(error) (libs/ddb/apiError.js). The heading is the page's
 * h1 and its title. On the site of a customer "no access" reads "not found".
 */
import { computed, getCurrentInstance, inject, watch, useId } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { setTitle } from '@/libs/utils';
import { homeLocation, loginLocation } from '@/libs/authRoutes';
import { myOrganizationSlug } from '@/libs/defaultOrganization';
import { currentSite } from '@/libs/branding/site';
import { currentPath } from '@/libs/routeQuery';
import { LoadErrorKind } from '@/libs/ddb/apiError';
import { busyLabel, busyPageText } from '@/libs/dataset/busyReason';
import { useAuthStore } from '@/stores/auth';
import { xAuthAvailable, xAuthSignOut } from '@/libs/api/xauth';

const props = defineProps({
    /** A LoadErrorKind value: 'not-found', 'no-access', 'sign-in', 'invalid-link', 'busy' */
    kind: {
        type: String, required: true,
        validator: value => Object.values(LoadErrorKind).includes(String(value))
    },
    /** What was asked for: 'organization', 'dataset', 'file', 'view' or 'page' */
    resource: { type: String, default: 'page' },
    /** Its name as the address gives it (a slug, a file path, the address of a page) */
    name: { type: String, default: '' },
    /** Says why in place of the kind's own text (the reason a link is not valid) */
    message: { type: String, default: '' },
    /** The page's own way back, first among the actions (a viewer: its dataset) */
    backTo: { type: [String, Object], default: null },
    backLabel: { type: String, default: 'Back' },
    /** The busy state of a busy dataset ({ kind, taskId, progress }), for the 'busy' kind */
    busy: { type: Object, default: null },
    /** The page's own actions, after its links: { label, icon, run, disabled } (neutral buttons) */
    actions: { type: Array, default: () => [] }
});

const headingId = useId();
// On the site of a customer nothing says that something private is there: it may be another customer's, and the Registry
// does not say whose it is
const shownKind = computed(() => (props.kind === LoadErrorKind.NO_ACCESS && currentSite() ? LoadErrorKind.NOT_FOUND : props.kind));
// Provided by the app: the page is embedded in another one
const embed = inject('embed', false);

const signedIn = () => typeof reg.isLoggedIn === 'function' && reg.isLoggedIn();
const quoted = computed(() => (props.name ? `"${props.name}"` : `This ${props.resource}`));

const heading = computed(() => {
    const noun = props.resource;
    switch (shownKind.value) {
        case LoadErrorKind.NO_ACCESS: return `You do not have access to this ${noun}`;
        case LoadErrorKind.SIGN_IN: return `Sign in to open this ${noun}`;
        case LoadErrorKind.INVALID_LINK: return 'This link is not valid';
        case LoadErrorKind.BUSY: return busyPageText(props.busy, props.name).heading;
        default: return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} not found`;
    }
});

// Why a missing thing is missing, by what it is
const NOT_FOUND_TEXT = {
    organization: 'Check the address, or pick the organization in Organizations.',
    dataset: 'It may have been renamed or deleted.',
    file: 'The file, or its dataset, may have been moved, renamed or deleted.',
    view: 'It may have been deleted.',
    page: 'Check the address.'
};

const text = computed(() => {
    if (props.message) return props.message;
    switch (shownKind.value) {
        case LoadErrorKind.NO_ACCESS:
            return `${quoted.value} is private. Ask its owner for access, or sign in as another user.`;
        case LoadErrorKind.SIGN_IN:
            return `${quoted.value} is not public. Sign in to open it: you come back here afterwards.`;
        case LoadErrorKind.INVALID_LINK:
            return 'The address cannot be read. Check that the link was copied whole.';
        case LoadErrorKind.BUSY:
            return busyPageText(props.busy, props.name).text;
        default:
            return `${quoted.value} does not exist. ${NOT_FOUND_TEXT[props.resource] ?? NOT_FOUND_TEXT.page}`;
    }
});

const icon = computed(() => ({
    [LoadErrorKind.NO_ACCESS]: 'fa-solid fa-lock',
    [LoadErrorKind.SIGN_IN]: 'fa-solid fa-right-to-bracket',
    [LoadErrorKind.INVALID_LINK]: 'fa-solid fa-link-slash',
    [LoadErrorKind.BUSY]: 'fa-solid fa-hourglass-half'
})[shownKind.value] ?? 'fa-solid fa-magnifying-glass');

// The organization the link to the user's own datasets names (one-organization installs: that one): the user name, as
// finding the default organization takes a request, which waits for the click (openMyDatasets)
function myOrganization() {
    // A guest owns no organization that is open; on a customer's site the list of its organizations is the way
    if (!signedIn() || reg.account?.value?.guest || currentSite()) return null;
    const single = globalThis.HubOptions?.singleOrganization;
    return single !== undefined ? single : (reg.getUsername?.() || null);
}

/**
 * A plain click on "Go to my datasets" opens the default organization of the user, as "My datasets" of the user menu
 * does. A click that opens a new tab follows the address of the link.
 * @param {MouseEvent} event
 * @param {string} userName
 */
async function openMyDatasets(event, userName) {
    if (!router) return;
    event.preventDefault();
    const from = router.currentRoute.value.fullPath;
    const org = await myOrganizationSlug(userName);
    // Gone elsewhere, or signed out, meanwhile: the user is not pulled away
    if (router.currentRoute.value.fullPath !== from || !signedIn()) return;
    router.push({ name: 'Datasets', params: { org } }).catch(() => { });
}

/** @typedef {{ to: import('vue-router').RouteLocationRaw, label: string, icon: string, open?: (event: MouseEvent) => void }} StateLink */

const links = computed(() => {
    /** @type {StateLink[]} */
    const list = [];
    const signIn = { to: loginLocation(currentPath()), label: 'Sign in', icon: 'fa-solid fa-right-to-bracket' };
    const back = props.backTo ? { to: props.backTo, label: props.backLabel, icon: 'fa-solid fa-arrow-left' } : null;
    if (!signedIn()) {
        // No session: Organizations needs one (the Registry lists them to users only); Sign in instead
        if (shownKind.value === LoadErrorKind.SIGN_IN) list.push(signIn);
        if (back) list.push(back);
        if (shownKind.value !== LoadErrorKind.SIGN_IN) list.push(signIn);
        return list;
    }
    if (back) list.push(back);
    const mine = shownKind.value === LoadErrorKind.NO_ACCESS ? myOrganization() : null;
    // Home: Organizations, or the datasets of a one-organization install (already there as mine)
    const home = homeLocation();
    if (mine) {
        list.push({
            to: { name: 'Datasets', params: { org: mine } }, label: 'Go to my datasets', icon: 'fa-solid fa-database',
            open: embed || home.name === 'Datasets' ? undefined : event => openMyDatasets(event, mine)
        });
    }
    if (home.name === 'Organizations') list.push({ to: home, label: 'Go to Organizations', icon: 'fa-solid fa-sitemap' });
    else if (!mine) list.push({ to: home, label: 'Go to datasets', icon: 'fa-solid fa-database' });
    return list;
});

// No access with a session: another account may have it (not in a frame, which has no session cookie)
const signedInHere = computed(() => shownKind.value === LoadErrorKind.NO_ACCESS && signedIn() && !embed);

// The router keeps the previous address of this tab in the history state
const canGoBack = computed(() => !embed && !props.backTo && !!window.history.state?.back);

function goBack() {
    window.history.back();
}

/**
 * Signed out first (of the website's single sign-on too, which would sign the same user in again): Login sends a
 * signed-in user straight back here.
 * @param {import('vue-router').Router} router
 */
async function signInAsAnotherUser(router) {
    const back = loginLocation(currentPath());
    useAuthStore().logout();
    const websiteSignOut = xAuthSignOut().catch(e => console.warn('Logout error:', e.message));
    await router.push(back).catch(() => { });
    await websiteSignOut;
}

// A visitor the website has signed in (its cookie) is signed in here without a form: Login does it with the cookie and
// comes back to this page. Not in a frame (no sign-in to offer there), and not after a sign-out on purpose
// (xAuthAvailable is false then). When the cookie does not sign them in, Login stays and asks.
// (the router when there is one: a page that mounts the state without it only has no sign-in to go to)
const router = getCurrentInstance()?.appContext.config.globalProperties.$router ?? null;
watch(() => shownKind.value === LoadErrorKind.SIGN_IN && !signedIn() && !embed && xAuthAvailable(), signInWithWebsite => {
    if (signInWithWebsite) router?.replace(loginLocation(currentPath())).catch(() => { });
}, { immediate: true });

watch(heading, value => setTitle(value), { immediate: true });
</script>

<style scoped>
.resource-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    /* Content taller than the screen starts at the top, where it can be scrolled to */
    justify-content: safe center;
    gap: var(--ddb-spacing-sm);
    min-height: 0;
    overflow-y: auto;
    padding: var(--ddb-spacing-xl) var(--ddb-spacing-md);
    text-align: center;
    background: var(--ddb-bg);
    color: var(--ddb-text);
}

.resource-state-icon {
    font-size: 2.5rem;
    color: var(--ddb-text-muted);
}

.resource-state h1 {
    margin: 0;
}

.resource-state-progress {
    margin: 0;
    color: var(--ddb-text-secondary);
    font-variant-numeric: tabular-nums;
}

.resource-state-text {
    max-width: 36rem;
    margin: 0;
    color: var(--ddb-text-secondary);
    overflow-wrap: anywhere;
}

.resource-state-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--ddb-spacing-sm);
    margin-top: var(--ddb-spacing-md);
}

.resource-state-action {
    display: inline-flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    padding: 0.5rem 1rem;
    border: var(--ddb-border-width) solid var(--ddb-border-medium);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-bg);
    color: var(--ddb-text);
    font: inherit;
    text-decoration: none;
    cursor: pointer;
}

.resource-state-action:disabled {
    opacity: var(--p-disabled-opacity, 0.6);
    cursor: default;
}

.resource-state-action:hover:not(:disabled) {
    background: var(--ddb-bg-hover);
}

.resource-state-action.primary {
    border-color: var(--ddb-primary);
    background: var(--ddb-primary);
    color: var(--ddb-text-on-color);
}

.resource-state-action.primary:hover {
    background: var(--ddb-primary-hover);
}

/* The Hub's ring: the --ddb-focus-ring-* set */
.resource-state-action:focus-visible {
    outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
    outline-offset: var(--ddb-focus-ring-offset);
}
</style>
