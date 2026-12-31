// @ts-check
/**
 * useInvitationVisit - what the page of an invitation link does (/invite/{token}).
 *
 * The state is 'loading', 'form', 'gone' (unknown, cancelled or used: the Registry does not say which), 'ended', 'full'
 * (the team has no free place), 'unavailable' (no answer: the service behind the sign-in is down, or the network),
 * 'error' (the invitation cannot be opened) or 'joined' (a new local account: its user name is shown before going on).
 * `retry` sends again what was not accepted: the opening, or the acceptance.
 *
 * In the form, `mode` is how the person joins: 'new' (a password for a new account), 'signin' (an existing account) or
 * 'session' (the account signed in now). `question` is what the Registry asks before it accepts: another address than
 * the invited one, or data that closes with the acceptance. The answers are added to the request, which is sent again.
 */
import { onBeforeUnmount, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import reg from '@/libs/api/sharedRegistry';
import { useAuthStore } from '@/stores/auth';
import { isNotFound, isTooManyRequests, isUnanswered, isServiceUnavailable } from '@/libs/ddb/apiError';
import { waitText } from '@/libs/http/retryAfter';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import { Features } from '@/libs/features';
import { EXPIRED_TEXT, homeLocation } from '@/libs/authRoutes';
import { notify } from '@/libs/notify';

export const ACCOUNT_EXISTS_TEXT = 'This address already has an account. Sign in with its password.';
export const SIGN_IN_AGAIN_TEXT = 'Sign in again to accept the invitation.';

/** @param {any} e */
const throttledText = e => e.detail || `Too many attempts, try again ${e.retryAfter != null ? `in ${waitText(e.retryAfter)}` : 'later'}.`;

/** @typedef {{ kind: 'otherAddress', accountName: string, accountAddress: string|null } | { kind: 'closesData', organizations: string[] }} Question */

export function useInvitationVisit() {
    const route = useRoute();
    const router = useRouter();
    const auth = useAuthStore();
    const token = String(route.params.token);

    const state = ref(/** @type {'loading'|'form'|'gone'|'ended'|'full'|'unavailable'|'error'|'joined'} */ ('loading'));
    const mode = ref(/** @type {'new'|'signin'|'session'} */ ('new'));
    const invitation = ref(/** @type {any} */ (null));
    const question = ref(/** @type {Question|null} */ (null));
    const busy = ref(false);
    // What the form says: why the last attempt did not work, and why the form changed
    const formError = ref('');
    const notice = ref('');
    const fieldErrors = ref(/** @type {Record<string, string>} */ ({}));
    // The sign-in form is there because the address has an account: there is none to create
    const accountExists = ref(false);
    const failure = ref('');
    // What the user name field of the sign-in form starts with
    const signInName = ref('');
    const newUserName = ref('');
    /** @type {Record<string, any>} */
    let request = {};
    /** @type {string[]} */
    let joined = [];
    // Whether an acceptance was sent and not answered with a yes: Try again sends it again
    let accepting = false;

    let left = false;
    onBeforeUnmount(() => { left = true; });

    const isDirectory = () => invitation.value?.signIn === 'directory';
    // A directory takes its user names; a local account and, when the server says so, the website take the address too
    const takesAddress = () => invitation.value?.signIn === 'local'
        || (invitation.value?.signIn === 'website' && !!auth.feature(Features.EMAIL_SIGN_IN));

    function clearMessages() {
        formError.value = '';
        notice.value = '';
        fieldErrors.value = {};
        accountExists.value = false;
        question.value = null;
    }

    /** @param {'new'|'signin'} to @param {string} [name]  what the user name field starts with */
    function show(to, name) {
        clearMessages();
        mode.value = to;
        if (name !== undefined) signInName.value = name;
    }

    /** Ends the session: the person joins with another account, or the session is not accepted. */
    async function signOut() {
        await auth.logout();
    }

    async function open() {
        accepting = false;
        state.value = 'loading';
        try {
            const answer = await reg.team.openInvitation(token);
            if (left) return;
            invitation.value = answer;
            signInName.value = answer.signIn === 'directory' ? '' : answer.email;
            mode.value = auth.isLoggedIn ? 'session' : (answer.signIn === 'directory' ? 'signin' : 'new');
            state.value = 'form';
        } catch (e) {
            if (left) return;
            const error = /** @type {any} */ (e);
            // The Registry refuses every request that carries a session it does not accept: that session ends here
            if (error.status === 401 && auth.isLoggedIn) {
                await signOut();
                await open();
            } else if (isNotFound(error)) state.value = 'gone';
            else if (error.status === 410) state.value = 'ended';
            else if (isServiceUnavailable(error) || isUnanswered(error)) state.value = 'unavailable';
            else {
                failure.value = isTooManyRequests(error) ? throttledText(error) : formMessageOf(error, 'Cannot open the invitation.');
                state.value = 'error';
            }
        }
    }

    /** @param {string} name */
    async function signInAgain(name) {
        await signOut();
        show('signin', name);
    }

    /** @param {any} e  the refusal of an acceptance */
    async function refused(e) {
        question.value = null;
        // What a refusal does not replace is the form, with what it says
        state.value = 'form';
        if (isNotFound(e)) state.value = 'gone';
        else if (e.status === 410) state.value = 'ended';
        else if (e.status === 409 && e.code === 'limit') state.value = 'full';
        else if (e.status === 409 && e.code === 'accountExists') {
            show('signin', takesAddress() ? invitation.value.email : '');
            accountExists.value = true;
            notice.value = ACCOUNT_EXISTS_TEXT;
        } else if (e.status === 409 && e.code === 'otherAddress') {
            question.value = { kind: 'otherAddress', accountName: e.accountName, accountAddress: e.accountAddress ?? null };
        } else if (e.status === 409 && e.code === 'closesData') {
            question.value = { kind: 'closesData', organizations: e.organizations ?? [] };
        } else if (e.status === 409 && e.code === 'signInNeeded') {
            await signInAgain(e.accountName);
            notice.value = SIGN_IN_AGAIN_TEXT;
        } else if (e.status === 401 && mode.value === 'session') {
            await signInAgain(signInName.value);
            notice.value = EXPIRED_TEXT;
        } else if (e.status === 401 && mode.value === 'signin') {
            formError.value = takesAddress() ? 'Incorrect username, e-mail or password.' : 'Incorrect username or password.';
        } else if (isTooManyRequests(e)) formError.value = throttledText(e);
        else if (isServiceUnavailable(e) || isUnanswered(e)) state.value = 'unavailable';
        else {
            const byField = e.status === 400 ? fieldErrorsOf(e, { newPassword: 'password' }, ['username', 'password']) : {};
            if (Object.keys(byField).length) fieldErrors.value = byField;
            else formError.value = formMessageOf(e, 'Cannot accept the invitation.');
        }
    }

    function goToOrganizations() {
        const target = joined.length === 1 ? { name: 'Datasets', params: { org: joined[0] } } : homeLocation();
        router.replace(target).catch(() => { });
    }

    /** Sends the request as it is now. */
    async function send() {
        if (busy.value) return;
        busy.value = true;
        accepting = true;
        formError.value = '';
        fieldErrors.value = {};
        // What is on the screen (a question, a card with Try again) stays until the answer
        const newAccount = 'newPassword' in request;
        try {
            const answer = await auth.acceptInvitation({ ...request });
            if (left) return;
            joined = answer.organizations ?? [];
            notify.success(`You joined ${invitation.value.customer}`, { summary: 'Invitation' });
            // A local account signs in with its user name, which the Registry made: the person has to see it
            if (newAccount && invitation.value.signIn === 'local') {
                newUserName.value = answer.username;
                state.value = 'joined';
            } else goToOrganizations();
        } catch (e) {
            if (!left) await refused(e);
        } finally {
            busy.value = false;
        }
    }

    /**
     * Accepts, in the way of `mode`.
     * @param {{ username?: string, password?: string }} [values]  the fields of the form
     */
    function accept({ username, password } = {}) {
        notice.value = '';
        request = { token };
        if (mode.value === 'new') request.newPassword = password;
        else if (mode.value === 'signin') Object.assign(request, { username: username?.trim(), password });
        return send();
    }

    const retry = () => (accepting ? send() : open());

    /** The person said yes to the question shown. */
    function confirm() {
        if (question.value?.kind === 'otherAddress') request.confirmAddress = true;
        else if (question.value?.kind === 'closesData') request.confirmClose = true;
        return send();
    }

    /** The person wants to join with another account than the one that was asked about. */
    async function useAnotherAccount() {
        if (auth.isLoggedIn) await signOut();
        show('signin', takesAddress() ? invitation.value.email : '');
    }

    void open();

    return {
        state, mode, invitation, question, busy, formError, notice, fieldErrors, accountExists, failure, signInName, newUserName,
        isDirectory, takesAddress, accept, confirm, retry, show, useAnotherAccount, goToOrganizations,
        dismissQuestion: () => { question.value = null; }
    };
}
