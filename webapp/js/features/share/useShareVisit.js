// @ts-check
/**
 * useShareVisit - what the page of a share link does (/s/{token}/{rest}). Nothing of the dataset shows before the
 * Registry confirms the link: with a session the browser still has (the root entry of the remembered dataset says so),
 * or with the opening of the link, after its password when it has one. The page then goes to the dataset.
 *
 * The state is 'opening' (only the loading indicator), 'password' (the form), 'unknown' (the link does not work),
 * 'ended' or 'error' (no answer, or an error of the server: `retry` asks again). An answer that arrives after the
 * visitor left does nothing.
 */
import { computed, onBeforeUnmount, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import reg from '@/libs/api/sharedRegistry';
import { useAuthStore } from '@/stores/auth';
import { useNow } from '@/composables/useTimers';
import { isNotFound, isTooManyRequests } from '@/libs/ddb/apiError';
import { currentPath, replaceRoute } from '@/libs/routeQuery';
import { waitText } from '@/libs/http/retryAfter';
import { markOpened, readRootEntry } from '@/libs/shareLinks/linkSession';
import { pageOfShareRoute } from '@/libs/shareLinks/shareAddresses';
import { datasetOfToken, rememberToken } from '@/libs/shareLinks/tokenMemory';

export const WRONG_PASSWORD_TEXT = 'The password is not correct.';
export const UNKNOWN_LINK_TEXT = 'This link does not work. Ask the person who sent it for a new one.';
export const ENDED_LINK_TEXT = 'This link has ended. Ask the person who sent it for a new one.';

/** @param {number|null} seconds  the wait the server asked for, when it said */
const waitMessage = seconds => `Too many attempts, try again ${seconds === null ? 'later' : `in ${waitText(seconds)}`}.`;

export function useShareVisit() {
    const route = useRoute();
    const router = useRouter();
    const auth = useAuthStore();
    const token = String(route.params.token);

    const state = ref(/** @type {'opening'|'password'|'unknown'|'ended'|'error'} */ ('opening'));
    const password = ref('');
    // The password is being checked: the form stays, with the focus where it is
    const busy = ref(false);
    const wrong = ref(false);
    const failure = ref('');
    // What a screen reader is told once, when an attempt is refused (the countdown beside the field is not read out)
    const announcement = ref('');
    // A refusal for too many attempts, and until when it says to wait (0: it did not say)
    const throttled = ref(false);
    const waitUntil = ref(0);
    const now = useNow();
    const secondsLeft = computed(() => Math.max(0, Math.ceil((waitUntil.value - now.value) / 1000)));
    const waiting = computed(() => throttled.value && secondsLeft.value > 0);
    const message = computed(() => {
        if (wrong.value) return WRONG_PASSWORD_TEXT;
        if (!throttled.value) return '';
        if (!waitUntil.value) return waitMessage(null);
        return secondsLeft.value > 0 ? waitMessage(secondsLeft.value) : '';
    });
    // The password of the request that failed, for Try again
    /** @type {string|undefined} */
    let sent;

    let left = false;
    onBeforeUnmount(() => { left = true; });
    const stale = () => left || String(route.params.token) !== token;

    /**
     * The Registry refuses every request that carries an account session it does not accept, the opening of a link too:
     * that session ends here.
     * @param {any} e
     * @returns {Promise<boolean>}  whether it ended, so the request can be made again
     */
    async function endRefusedAccount(e) {
        if (e?.status !== 401 || !auth.isLoggedIn) return false;
        await auth.logout();
        return true;
    }

    /** The dataset of the remembered token, when the browser still has a session of its link; else null. */
    async function datasetWithSession() {
        const known = datasetOfToken(token);
        if (!known) return null;
        try {
            const entries = await readRootEntry(reg.Organization(known.org).Dataset(known.ds),
                { cache: false, httpCache: 'no-store', skipUnauthorized: true });
            return entries?.[0]?.properties?.sharedLink ? known : null;
        } catch (e) {
            // Refused, busy or unanswered: the opening of the link tells what there is to tell
            if (!stale()) await endRefusedAccount(e);
            return null;
        }
    }

    /** @param {{ org: string, ds: string }} dataset */
    async function goTo(dataset) {
        state.value = 'opening';
        // The address bar, not the route: it has the hash as the link wrote it, and no one-shot notice that was shown here
        const page = pageOfShareRoute(router, dataset, currentPath());
        await replaceRoute(router, page.address, page.state);
    }

    /** @param {any} e @param {string|undefined} attempt */
    function refused(e, attempt) {
        if (isNotFound(e)) state.value = 'unknown';
        else if (e?.status === 410) state.value = 'ended';
        else if (attempt !== undefined && e?.status === 400 && e.errors?.password) {
            state.value = 'password';
            wrong.value = true;
            announcement.value = WRONG_PASSWORD_TEXT;
        } else if (attempt !== undefined && isTooManyRequests(e)) {
            const seconds = typeof e.retryAfter === 'number' ? e.retryAfter : null;
            now.value = Date.now();
            state.value = 'password';
            throttled.value = true;
            waitUntil.value = seconds === null ? 0 : now.value + seconds * 1000;
            announcement.value = waitMessage(seconds);
        } else {
            state.value = 'error';
            failure.value = e?.message || 'Cannot open the link.';
        }
    }

    /** @param {string} [attempt]  the password, when the visitor typed one */
    async function open(attempt) {
        sent = attempt;
        let answer;
        try {
            answer = await reg.openShareLink(token, attempt);
        } catch (e) {
            if (stale()) return;
            if (await endRefusedAccount(e)) await open(attempt);
            else refused(e, attempt);
            return;
        }
        if (stale()) return;
        if (answer?.state === 'password-required') {
            state.value = 'password';
        } else if (answer?.state === 'open' && answer.orgSlug && answer.dsSlug) {
            const dataset = { org: String(answer.orgSlug), ds: String(answer.dsSlug) };
            rememberToken(dataset, token);
            markOpened(dataset);
            await goTo(dataset);
        } else {
            refused(null, attempt);
        }
    }

    async function visit() {
        state.value = 'opening';
        sent = undefined;
        const known = await datasetWithSession();
        if (stale()) return;
        if (!known) {
            await open();
            return;
        }
        rememberToken(known, token);
        await goTo(known);
    }

    /** Sends the password in the field. */
    async function submit() {
        if (busy.value || waiting.value || !password.value) return;
        busy.value = true;
        wrong.value = false;
        throttled.value = false;
        announcement.value = '';
        try {
            await open(password.value);
        } finally {
            busy.value = false;
        }
    }

    function retry() {
        if (sent === undefined) return visit();
        state.value = 'opening';
        return open(sent);
    }

    void visit();

    return { state, password, busy, wrong, waiting, message, announcement, failure, submit, retry };
}
