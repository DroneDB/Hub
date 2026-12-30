<template>
    <div id="login" class="page-scroll">
        <div class="login-container">
            <div v-if="xAuthInProgress" class="login-loading">
                <ProgressSpinner class="login-spinner" />
            </div>
            <div v-else>
                <h1>Welcome Back</h1>
                <p>{{ site ? `Sign in to ${site.name}` : 'Sign in with your credentials' }}</p>
                <!-- Why the app brought the user here (the one-shot notice) -->
                <MessageBox v-if="noticeText" severity="info" class="login-notice">{{ noticeText }}</MessageBox>
                <Card>
                    <template #content>
                        <Form ref="formRef" :resolver="resolver" class="login-form" aria-label="Sign in" @submit="submit(signIn, $event)">
                            <template #default="$form">
                                <!-- Why the sign-in failed, inside the card, above the fields -->
                                <MessageBox v-if="formError" severity="error" role="alert" class="login-error">
                                    {{ formError }}
                                    <!-- An account without a plan: where to choose one -->
                                    <PlansLink v-if="noPlan" class="login-plans" />
                                </MessageBox>
                                <div class="login-field">
                                    <IconField>
                                        <InputIcon class="fa-solid fa-user" />
                                        <InputText ref="usernameInput" name="username" :placeholder="usernameLabel" :aria-label="usernameLabel"
                                                   autocomplete="username" autocorrect="off" autocapitalize="none" fluid
                                                   :readonly="busy" :invalid="!!errorOf($form, 'username')"
                                                   :aria-invalid="errorOf($form, 'username') ? 'true' : undefined"
                                                   :aria-describedby="errorOf($form, 'username') ? 'login-username-error' : undefined" />
                                    </IconField>
                                    <FieldError id="login-username-error" :message="errorOf($form, 'username')" />
                                </div>
                                <div class="login-field">
                                    <IconField>
                                        <InputIcon class="fa-solid fa-key" />
                                        <PasswordInput name="password" input-id="login-password" placeholder="Password" aria-label="Password"
                                                       autocomplete="current-password" :readonly="busy" :invalid="!!errorOf($form, 'password')"
                                                       :describedby="errorOf($form, 'password') ? 'login-password-error' : ''" />
                                    </IconField>
                                    <FieldError id="login-password-error" :message="errorOf($form, 'password')" />
                                </div>
                                <Button type="submit" label="Login" :loading="busy" class="w-100" size="large" />
                            </template>
                        </Form>
                    </template>
                </Card>
                <a v-if="passwordResetUrl" class="login-reset" :href="passwordResetUrl" target="_blank" rel="noopener">Forgot password?</a>
                <div v-if="showRegistrationLink" style="margin-top:1rem">If you don't have an account, you can register for free on <a
                    class="d-inline-block py-1" target="_blank" href="https://dronedb.app/register/">dronedb.app</a></div>
                <LegalLinks class="login-legal" />
            </div>
        </div>
    </div>
</template>

<script>
import MessageBox from '@/components/MessageBox.vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Form from '@primevue/forms/form';
import Card from 'primevue/card';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import ProgressSpinner from 'primevue/progressspinner';
import reg from '@/libs/api/sharedRegistry';
import { xAuthAvailable, getXAuthToken } from '@/libs/api/xauth';
import PasswordInput from '@/components/PasswordInput.vue';
import FieldError from '@/components/FieldError.vue';
import LegalLinks from '@/components/LegalLinks.vue';
import PlansLink from '@/components/PlansLink.vue';
import { ref } from 'vue';
import { createResolver } from '@/libs/forms/resolver';
import { useHubForm } from '@/composables/useHubForm';
import { usernameProblem, loginPasswordProblem } from '@/libs/accountProblems';
import { isBadRequest, isUnauthorized, isTooManyRequests, isPaymentRequired, isServiceUnavailable } from '@/libs/ddb/apiError';
import { waitText } from '@/libs/http/retryAfter';
import { mapStores } from 'pinia';
import { useAuthStore } from '@/stores/auth';
import { Features } from '@/libs/features';
import { currentSite } from '@/libs/branding/site';
import { NOTICE_QUERY, Notice, homeLocation, isAppPath, noticeText, parseNotice, withoutNotice } from '@/libs/authRoutes';

/**
 * A sign-in refused over a limit (too many attempts from this address, or a user name locked after wrong passwords):
 * the server's one text for both, which says how long to wait; a refusal without one (a proxy's) gets the same text,
 * with the wait of its Retry-After.
 * @param {any} e  the ApiError of the 429
 */
function tooManyAttemptsText(e) {
    if (e.detail) return e.detail;
    return `Too many sign-in attempts, try again ${e.retryAfter != null ? `in ${waitText(e.retryAfter)}` : 'later'}`;
}

/**
 * Whether the server takes the e-mail address as well as the user name. Read at each use, never kept: after a sign-out
 * the flags are loaded again while the page is already shown.
 */
const takesEmail = () => !!useAuthStore().feature(Features.EMAIL_SIGN_IN);

/**
 * The text of a sign-in that failed, for the card: of the form and of the website's token.
 * @param {any} e  the error of the sign-in
 */
function signInMessage(e) {
    if (isBadRequest(e) || isUnauthorized(e)) {
        return takesEmail() ? 'Incorrect username, e-mail or password.' : 'Incorrect username or password.';
    }
    if (isTooManyRequests(e)) return tooManyAttemptsText(e);
    return (e && e.message) || 'Cannot sign in.';
}

export default {
    name: 'LoginPage',
    components: {
        MessageBox, Button, InputText, Card, IconField, InputIcon, ProgressSpinner, Form, PasswordInput, FieldError, LegalLinks, PlansLink
    },
    setup: function () {
        // One form: Enter and the button are one guarded submit, the fields are checked
        // before any request, and the validators are the ones of libs/accountProblems
        // Whether the last refusal was for the plan
        const noPlan = ref(false);
        const form = useHubForm({
            fields: ['username', 'password'],
            // A refusal of the credentials says one thing, whichever of the two is wrong: an
            // `errors` member of the answer is not shown at a field either
            fieldErrors: false,
            formMessage: error => {
                noPlan.value = isPaymentRequired(error);
                return signInMessage(error);
            }
        });
        const resolver = createResolver({
            username: value => usernameProblem(value, { emailSignIn: takesEmail() }),
            password: loginPasswordProblem
        });
        return { ...form, resolver, noPlan };
    },
    data: function () {
        return {
            xAuthInProgress: false
        }
    },
    computed: {
        ...mapStores(useAuthStore),
        usernameLabel: function () {
            return takesEmail() ? 'Username or e-mail' : 'Username';
        },
        // Where a forgotten password is reset; a server without such a page configures none
        passwordResetUrl: function () {
            return HubOptions.passwordResetUrl;
        },
        // The brand of the customer on their site, null on the main address
        site: function () {
            return currentSite();
        },
        // A new account is made at the main address, not on a customer's site
        showRegistrationLink: function() {
            return HubOptions.showRegistrationLink !== false && !this.site;
        },
        // The router's query keeps the notice that the shared handler removed from the address:
        // shown on this visit of the page, not after a reload
        noticeText: function () {
            const notice = parseNotice(this.$route.query[NOTICE_QUERY]);
            return notice && (notice.kind === Notice.EXPIRED || notice.kind === Notice.ENDED) ? noticeText(notice) : '';
        }
    },
    beforeMount: function () {
        if (reg.ensureLoggedIn()) {
            this.redirectAfterLogin();
        } else if (xAuthAvailable()) {
            this.xAuthInProgress = true;
        }
    },
    mounted: async function () {
        if (!this.xAuthInProgress) this.focusUsername();
        if (this.xAuthInProgress) {
            let failure;
            try {
                await this.authStore.login(null, null, getXAuthToken());
                this.redirectAfterLogin();
            } catch (e) {
                console.error(e);
                failure = e;
            }
            this.xAuthInProgress = false;
            await this.focusUsername();
            // No plan, or no sign-in now: the card says so. Any other refusal shows the empty form (a token works once
            // and its cookie stays, so that is a normal visit and the user typed nothing). Set once the form is there:
            // its watcher clears the message while the fields register
            if (isPaymentRequired(failure) || isServiceUnavailable(failure)) {
                this.noPlan = isPaymentRequired(failure);
                this.formError = signInMessage(failure);
            }
        }
    },
    methods: {
        // Back to the page that asked for a sign-in (router guard, expired session), else home;
        // a notice is not carried there
        redirectAfterLogin: function () {
            const redirect = this.$route.query.redirect;
            this.$router.replace(isAppPath(redirect) ? withoutNotice(redirect) : homeLocation());
        },
        // The sign-in starts with the focus in Username
        focusUsername: async function () {
            await this.$nextTick();
            this.$refs.usernameInput?.$el?.focus();
        },
        // The request of the form (useHubForm calls it once, with the checked values); a failure
        // reaches the form's message (the credentials are refused) or a field
        signIn: async function (values) {
            await this.authStore.login(values.username.trim(), values.password);
            this.redirectAfterLogin();
        }
    }
}
</script>

<style scoped>
#login {
    /* The card sits at a quarter of the height on a tall screen, not in a thin strip at the top */
    min-height: 100%;
    padding-top: clamp(2rem, 18vh, 20rem);
    text-align: center;
    display: flex;
    justify-content: center;

    .login-container {
        width: 100%;
        max-width: var(--ddb-login-max-width);
        padding: 0 var(--ddb-spacing-lg);
    }

    .login-spinner {
        width: 3rem;
        height: 3rem;
    }

    .login-form {
        display: flex;
        flex-direction: column;
        gap: 1rem;
    }

    .login-field {
        text-align: left;
    }

    .login-loading {
        display: flex;
        justify-content: center;
        padding: 2rem;
    }

    .login-error {
        text-align: left;
    }

    .login-notice {
        margin-bottom: 1rem;
    }

    .login-plans {
        font-weight: 600;
    }

    .login-legal {
        margin-top: var(--ddb-spacing-lg);
    }

    /* A line of its own under the card, tall enough to tap */
    .login-reset {
        display: block;
        width: fit-content;
        margin: var(--ddb-spacing-sm) auto 0;
        padding: 0.625rem var(--ddb-spacing-md);
    }
}
</style>