<template>
    <div class="invite-page page-scroll">
        <header class="invite-bar">
            <!-- Unseen until the invitation says whose it is: no other brand shows first -->
            <div class="invite-brand" :class="{ invisible: state === 'loading' }">
                <template v-if="logos">
                    <img :class="{ 'scheme-light': logos.dark !== logos.light }" :src="logos.light" :alt="logoAlt">
                    <img v-if="logos.dark !== logos.light" class="scheme-dark" :src="logos.dark" :alt="logoAlt">
                </template>
                <!-- A customer's brand is its logo and its name -->
                <span v-if="(ownBrand || !logos) && appName" class="invite-app-name">{{ appName }}</span>
            </div>
            <span v-if="auth.isLoggedIn" class="invite-user"><i class="fa-solid fa-user" aria-hidden="true" /> {{ auth.username }}</span>
        </header>

        <div class="invite-box">
            <LoadingSpinner v-if="state === 'loading'" size="lg" />

            <!-- Why the person cannot join now -->
            <Card v-else-if="refusal" class="invite-card invite-refusal" :data-state="state">
                <template #content>
                    <h1>{{ refusal.title }}</h1>
                    <p>{{ refusal.text }}</p>
                    <Button v-if="refusal.signIn" :severity="state === 'gone' ? 'primary' : 'secondary'" :outlined="state !== 'gone'"
                            label="Sign in" data-sign-in @click="$router.push({ name: 'Login' })" />
                    <Button v-else severity="secondary" outlined label="Try again" :loading="busy" data-retry @click="retry" />
                </template>
            </Card>

            <Card v-else-if="state === 'joined'" class="invite-card invite-refusal" data-state="joined">
                <template #content>
                    <h1>You joined {{ invitation.customer }}</h1>
                    <p>Your user name is <strong class="text-selectable">{{ newUserName }}</strong>. You need it, or your e-mail address, to sign in.</p>
                    <Button label="Continue" data-continue @click="goToOrganizations" />
                </template>
            </Card>

            <div v-else class="invite-join">
                <div class="invite-heading">
                    <h1>{{ heading.title }}</h1>
                    <p>{{ heading.text }}</p>
                </div>

                <Card class="invite-card">
                    <template #content>
                        <!-- Another address than the invited one: which account gets the access -->
                        <div v-if="question?.kind === 'otherAddress'" class="invite-stack" data-question="otherAddress">
                            <dl class="invite-accounts">
                                <dt>Invited</dt>
                                <dd>{{ invitation.email }}</dd>
                                <dt>{{ mode === 'session' ? 'You are signed in as' : 'You are signing in as' }} {{ question.accountName }}</dt>
                                <dd>{{ question.accountAddress ?? 'No e-mail address' }}</dd>
                            </dl>
                            <p>If you continue, <strong>{{ question.accountName }}</strong> gets the access.</p>
                            <Button :label="`Join as ${question.accountName}`" class="w-100" size="large" :loading="busy" data-confirm @click="confirm" />
                            <Button severity="secondary" text label="Use another account" :disabled="busy" data-other-account
                                    @click="useAnotherAccount" />
                        </div>

                        <!-- The acceptance closes what the person has open to others -->
                        <div v-else-if="question?.kind === 'closesData'" class="invite-stack" data-question="closesData">
                            <MessageBox severity="warn">
                                When you join, the public and unlisted data and the share links of these organizations stop working:
                                <strong v-for="name in question.organizations" :key="name" class="d-block">{{ name }}</strong>
                            </MessageBox>
                            <p>Nothing is deleted. They open again when you choose a plan.</p>
                            <Button label="Join and close my data" class="w-100" size="large" :loading="busy" data-confirm @click="confirm" />
                            <Button severity="secondary" text label="Do not join" :disabled="busy" data-dismiss @click="dismissQuestion" />
                        </div>

                        <div v-else class="invite-stack">
                            <ul class="invite-organizations">
                                <li v-for="org in invitation.organizations" :key="org.name">
                                    <strong>{{ org.name }}</strong>
                                    <!-- What the person can do, and the name the level has in the Hub -->
                                    <span class="invite-level">
                                        {{ permissionLevelExplanation(org.permissions) }}
                                        <small>{{ permissionLevelName(org.permissions) }}</small>
                                    </span>
                                </li>
                            </ul>
                            <hr>

                            <MessageBox v-if="notice" severity="info" data-notice>{{ notice }}</MessageBox>
                            <MessageBox v-if="formError" severity="error" role="alert" class="form-error">{{ formError }}</MessageBox>

                            <template v-if="mode === 'session'">
                                <Button :label="`Join as ${auth.username}`" class="w-100" size="large" :loading="busy" data-join @click="accept()" />
                                <Button severity="secondary" text label="Use another account" :disabled="busy" data-other-account
                                        @click="useAnotherAccount" />
                            </template>

                            <Form v-else :key="mode" ref="formRef" :resolver="resolver" :initial-values="{ username: signInName, password: '' }"
                                  class="invite-form" :aria-label="mode === 'new' ? 'Create your account' : 'Sign in'" @submit="onSubmit">
                                <template #default="$form">
                                    <div v-if="mode === 'new'">
                                        <span class="d-block fw-semibold">Your e-mail address</span>
                                        <p class="invite-address">{{ invitation.email }}</p>
                                        <!-- For the password manager: the account is the invited address -->
                                        <input type="email" :value="invitation.email" autocomplete="username" readonly tabindex="-1"
                                               aria-hidden="true" class="visually-hidden">
                                        <NewPasswordFields id-prefix="invite" :policy="passwordPolicy" :new-password="$form.password?.value ?? ''"
                                                           new-name="password" new-label="Choose a password" :with-confirmation="false"
                                                           :errors="{ password: fieldErrors.password || $form.password?.error?.message || '' }"
                                                           :readonly="busy" />
                                    </div>
                                    <template v-else>
                                        <div>
                                            <label for="invite-username" class="d-block mb-1 fw-semibold">
                                                {{ takesAddress() ? 'E-mail or user name' : 'User name' }}
                                            </label>
                                            <InputText id="invite-username" name="username" class="w-100" autocomplete="username" autocorrect="off"
                                                       autocapitalize="none" :readonly="busy"
                                                       :invalid="!!(fieldErrors.username || $form.username?.error?.message)"
                                                       :aria-invalid="fieldErrors.username || $form.username?.error?.message ? 'true' : undefined"
                                                       :aria-describedby="fieldErrors.username || $form.username?.error?.message ? 'invite-username-error' : undefined" />
                                            <FieldError id="invite-username-error" :message="fieldErrors.username || $form.username?.error?.message || ''" />
                                        </div>
                                        <div>
                                            <label for="invite-password" class="d-block mb-1 fw-semibold">Password</label>
                                            <PasswordInput name="password" input-id="invite-password" autocomplete="current-password" :readonly="busy"
                                                           :error="fieldErrors.password || $form.password?.error?.message || ''" />
                                        </div>
                                    </template>
                                    <Button type="submit" :label="mode === 'new' ? 'Join' : 'Sign in and join'" class="w-100" size="large"
                                            :loading="busy" />
                                </template>
                            </Form>
                        </div>
                    </template>
                </Card>

                <!-- A directory account cannot be made here -->
                <p v-if="!question && mode === 'new'" class="invite-below">
                    You already have an account?
                    <button type="button" class="invite-link" data-have-account :disabled="busy"
                            @click="show('signin', takesAddress() ? invitation.email : '')">Sign in</button>
                </p>
                <template v-if="!question && mode === 'signin'">
                    <p v-if="passwordResetUrl" class="invite-below">
                        <a :href="passwordResetUrl" target="_blank" rel="noopener">Forgot password?</a>
                    </p>
                    <p v-if="!accountExists && !isDirectory()" class="invite-below">
                        You have no account yet?
                        <button type="button" class="invite-link" data-no-account :disabled="busy" @click="show('new')">Create one</button>
                    </p>
                </template>
            </div>

            <LegalLinks class="invite-legal" />
        </div>
    </div>
</template>

<script setup>
/**
 * InvitePage - the page a person opens from an invitation link (features/team/useInvitationVisit says what it does). Its
 * bar has the logo only: there is nothing of the Hub to go to before the person joined.
 */
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import Button from 'primevue/button';
import Card from 'primevue/card';
import InputText from 'primevue/inputtext';
import Form from '@primevue/forms/form';
import FieldError from '@/components/FieldError.vue';
import LegalLinks from '@/components/LegalLinks.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import NewPasswordFields from '@/components/NewPasswordFields.vue';
import PasswordInput from '@/components/PasswordInput.vue';
import { useInvitationVisit } from './useInvitationVisit';
import { useAuthStore } from '@/stores/auth';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { inviteScope, setPageBrand } from '@/libs/branding/pageBrand';
import { brandLogos, headerLogos } from '@/libs/hubBranding';
import { createResolver } from '@/libs/forms/resolver';
import { usernameProblem, loginPasswordProblem, newPasswordProblem } from '@/libs/accountProblems';
import { permissionLevelExplanation, permissionLevelName } from '@/libs/datasetPermissions';
import { setTitle } from '@/libs/utils';

defineOptions({ name: 'InvitePage' });

const auth = useAuthStore();
const {
    state, mode, invitation, question, busy, formError, notice, fieldErrors, accountExists, failure, signInName, newUserName,
    isDirectory, takesAddress, accept, confirm, retry, show, useAnotherAccount, goToOrganizations, dismissQuestion
} = useInvitationVisit();

setTitle('Invitation');

// The customer's brand takes the page, also for a person who is signed in: the invitation is the customer's page. The
// colours, the title and the icon follow it (libs/branding/startPageBrand). An invitation that is over names no customer
const ownBrand = computed(() => (['gone', 'ended'].includes(state.value) ? null : invitation.value?.brand ?? null));
const scope = inviteScope(useRoute().params.token);
watch(ownBrand, brand => setPageBrand(scope, brand, { signedInToo: true }), { immediate: true });
const logos = computed(() => (ownBrand.value ? brandLogos(ownBrand.value) : headerLogos()));
const appName = computed(() => (ownBrand.value ? ownBrand.value.name : /** @type {any} */ (globalThis).HubOptions?.appName ?? ''));
// A customer's logo has its name written beside it
const logoAlt = computed(() => (ownBrand.value ? '' : appName.value || 'DroneDB'));
const passwordResetUrl = /** @type {any} */ (globalThis).HubOptions?.passwordResetUrl;
const passwordPolicy = computed(() => reg.features.value(Features.PASSWORD_POLICY));

// The cards of a person who cannot join now; none of them names the customer
const REFUSALS = {
    gone: { title: 'This invitation is no longer open', text: 'If you already joined, sign in.', signIn: true },
    ended: {
        title: 'This invitation has ended',
        text: 'Invitations work for 7 days. Ask the person who invited you to send a new one.',
        signIn: true
    },
    full: {
        title: 'The team is full',
        text: 'There is no free place at the moment. Tell the person who invited you. Your invitation stays open.',
        signIn: false
    },
    unavailable: {
        title: 'Joining is not available at the moment',
        text: 'Your invitation stays open. Try again in a few minutes.',
        signIn: false
    }
};
const refusal = computed(() => (state.value === 'error'
    ? { title: 'Cannot open the invitation', text: failure.value, signIn: false }
    : REFUSALS[state.value] ?? null));

const heading = computed(() => {
    if (question.value?.kind === 'otherAddress') {
        return { title: 'Is this the right account?', text: 'The invitation went to a different address.' };
    }
    if (question.value?.kind === 'closesData') {
        return { title: 'Your own data closes', text: 'You have data of your own and no plan now.' };
    }
    const { customer, invitedBy } = invitation.value;
    return { title: `Join ${customer}`, text: `${invitedBy} invites you to work on its drone data.` };
});

const formRef = ref(/** @type {any} */ (null));
const resolver = createResolver(() => (mode.value === 'new'
    ? { password: v => newPasswordProblem(v, { policy: passwordPolicy.value }) }
    : { username: v => usernameProblem(v, { emailSignIn: takesAddress() }), password: loginPasswordProblem }));

/** @param {{ valid: boolean, values: Record<string, any> }} event */
function onSubmit({ valid, values }) {
    if (!valid) {
        formRef.value?.$el?.querySelector('[aria-invalid="true"]')?.focus();
        return;
    }
    void accept(values);
}
</script>

<style scoped>
.invite-page {
    display: flex;
    flex-direction: column;
    min-height: 100%;
}

.invite-bar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-md);
    min-height: 3.5rem;
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    box-shadow: var(--ddb-shadow-md);
}

.invite-brand {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    min-width: 0;
}

/* A height, not a largest one: an SVG banner has no size of its own to shrink from */
.invite-brand img {
    height: 2rem;
    max-width: 100%;
    object-fit: contain;
}

.invite-app-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--ddb-font-size-lg);
    font-weight: 700;
}

.invite-user {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.invite-box {
    flex: none;
    width: 100%;
    max-width: var(--ddb-login-max-width);
    margin: 0 auto;
    padding: var(--ddb-spacing-xl) var(--ddb-spacing-lg);
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-lg);
    text-align: center;
}

.invite-box h1 {
    margin: 0;
    overflow-wrap: anywhere;
}

.invite-heading p {
    margin: var(--ddb-spacing-xs) 0 0;
    color: var(--ddb-text-secondary);
    overflow-wrap: anywhere;
}

.invite-join,
.invite-stack,
.invite-form {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.invite-stack {
    text-align: left;
    overflow-wrap: anywhere;
}

.invite-stack p {
    margin: 0;
}

.invite-stack hr {
    width: 100%;
    margin: 0;
    border: 0;
    border-top: var(--ddb-border-width) solid var(--ddb-border-light);
    opacity: 1;
}

.invite-refusal {
    text-align: left;
}

.invite-refusal h1 {
    font-size: var(--ddb-font-size-md);
}

.invite-organizations {
    list-style: none;
    margin: 0;
    padding: 0;
}

.invite-organizations li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 0 var(--ddb-spacing-md);
    padding: 0.125rem 0;
}

.invite-organizations strong {
    min-width: 0;
}

.invite-level {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    margin-left: auto;
    text-align: right;
}

/* A phone: the level is on a line of its own, under the organization */
@media only screen and (max-width: 575.98px) {
    .invite-level {
        flex-basis: 100%;
        align-items: flex-start;
        text-align: left;
    }
}

.invite-organizations span,
.invite-accounts dt {
    color: var(--ddb-text-secondary);
}

.invite-accounts {
    margin: 0;
}

.invite-accounts dt {
    font-weight: 400;
    font-size: var(--ddb-font-size-sm);
}

.invite-accounts dd {
    margin: 0 0 var(--ddb-spacing-sm);
    font-weight: 600;
}

.invite-address {
    margin-bottom: var(--ddb-spacing-md) !important;
}

.invite-below {
    margin: 0;
}

/* A button that reads as a link */
.invite-link {
    border: 0;
    padding: var(--ddb-spacing-xs);
    background: none;
    color: var(--ddb-link);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
}
</style>
