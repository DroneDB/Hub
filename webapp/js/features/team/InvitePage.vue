<template>
    <div class="invite-page page-scroll">
        <div class="invite-box">
            <!-- Unseen until the invitation says whose it is: no other brand shows first -->
            <div class="invite-brand" :class="{ invisible: state === 'loading' }">
                <template v-if="logos">
                    <img :class="{ 'scheme-light': logos.dark !== logos.light }" :src="logos.light" :alt="logoAlt">
                    <img v-if="logos.dark !== logos.light" class="scheme-dark" :src="logos.dark" :alt="logoAlt">
                </template>
                <!-- A customer's brand is its logo and its name -->
                <span v-if="(ownBrand || !logos) && appName" class="invite-app-name">{{ appName }}</span>
            </div>

            <LoadingSpinner v-if="state === 'loading'" size="lg" />

            <div v-else-if="state === 'gone'" class="invite-message" data-state="gone">
                <h1>This invitation is no longer open. If you already joined, sign in.</h1>
                <Button label="Sign in" data-sign-in @click="$router.push({ name: 'Login' })" />
            </div>

            <div v-else-if="state === 'ended'" class="invite-message" data-state="ended">
                <h1>This invitation has ended.</h1>
                <p>Ask the person who sent it for a new one.</p>
            </div>

            <div v-else-if="state === 'full'" class="invite-message" data-state="full">
                <h1>The team is full</h1>
                <p>{{ invitation.customer }} has no free place now. Ask {{ invitation.invitedBy }} to free one, then open the link again.</p>
                <Button severity="secondary" label="Try again" icon="fa-solid fa-rotate-right" @click="retry" />
            </div>

            <div v-else-if="state === 'error'" class="invite-message" data-state="error">
                <MessageBox severity="error">{{ failure }}</MessageBox>
                <Button label="Try again" icon="fa-solid fa-rotate-right" data-retry @click="retry" />
            </div>

            <div v-else-if="state === 'joined'" class="invite-message" data-state="joined">
                <h1>You joined {{ invitation.customer }}</h1>
                <p>Your user name is <strong class="text-selectable">{{ newUserName }}</strong>. You need it, or your e-mail address, to sign in.</p>
                <Button label="Continue" data-continue @click="goToOrganizations" />
            </div>

            <div v-else class="invite-join">
                <h1>Join {{ invitation.customer }}</h1>
                <p class="invite-who">{{ invitation.invitedBy }} invited <strong>{{ invitation.email }}</strong>.</p>
                <ul class="invite-organizations">
                    <li v-for="org in invitation.organizations" :key="org.name">
                        <strong>{{ org.name }}</strong>: {{ permissionLevelName(org.permissions) }}
                        <span class="invite-level-text">{{ permissionLevelExplanation(org.permissions) }}</span>
                    </li>
                </ul>

                <MessageBox v-if="notice" severity="info" class="invite-text" data-notice>{{ notice }}</MessageBox>
                <MessageBox v-if="formError" severity="error" role="alert" class="invite-text form-error">{{ formError }}</MessageBox>
                <MessageBox v-if="unavailable" severity="error" role="alert" class="invite-text" data-unavailable>
                    {{ unavailable }}
                    <Button severity="secondary" size="small" label="Try again" icon="fa-solid fa-rotate-right" class="ms-2" data-retry
                            :loading="busy" @click="send" />
                </MessageBox>

                <!-- What the Registry asks before it accepts -->
                <div v-if="question" class="invite-question" role="group" aria-labelledby="invite-question-text">
                    <MessageBox severity="warn" class="invite-text">
                        <p v-if="question.kind === 'otherAddress'" id="invite-question-text">
                            This invitation was sent to <strong>{{ invitation.email }}</strong>. You are joining with the account
                            <strong>{{ question.accountName }}</strong>, which has
                            <strong v-if="question.accountAddress">{{ question.accountAddress }}</strong>
                            <template v-else>no e-mail address</template>.
                        </p>
                        <template v-else>
                            <p id="invite-question-text">
                                Your public and unlisted data and your share links close when you join. This applies to these organizations:
                            </p>
                            <ul>
                                <li v-for="name in question.organizations" :key="name">{{ name }}</li>
                            </ul>
                        </template>
                    </MessageBox>
                    <Button :label="question.kind === 'otherAddress' ? `Join as ${question.accountName}` : 'Join and close them'" class="w-100"
                            :loading="busy" data-confirm @click="confirm" />
                    <Button v-if="question.kind === 'otherAddress'" severity="secondary" label="Use another account" class="w-100"
                            :disabled="busy" data-other-account @click="useAnotherAccount" />
                    <Button v-else severity="secondary" label="Cancel" class="w-100" :disabled="busy" data-dismiss @click="dismissQuestion" />
                </div>

                <div v-else-if="mode === 'session'" class="invite-actions">
                    <Button :label="`Join as ${auth.username}`" class="w-100" size="large" :loading="busy" data-join @click="accept()" />
                    <Button severity="secondary" text label="Use another account" :disabled="busy" data-other-account @click="useAnotherAccount" />
                </div>

                <div v-else class="invite-actions">
                    <Form :key="mode" ref="formRef" :resolver="resolver" :initial-values="{ username: signInName, password: '' }"
                          class="invite-form" :aria-label="mode === 'new' ? 'Create your account' : 'Sign in'" @submit="onSubmit">
                        <template #default="$form">
                            <div v-if="mode === 'new'">
                                <!-- For the password manager: the account is the invited address -->
                                <input type="email" :value="invitation.email" autocomplete="username" readonly tabindex="-1" aria-hidden="true"
                                       class="visually-hidden">
                                <NewPasswordFields id-prefix="invite" :policy="passwordPolicy" :new-password="$form.password?.value ?? ''"
                                                   new-name="password" new-label="Password" :with-confirmation="false"
                                                   :errors="{ password: fieldErrors.password || $form.password?.error?.message || '' }"
                                                   :readonly="busy" />
                            </div>
                            <template v-else>
                                <div>
                                    <label for="invite-username" class="d-block mb-1 fw-semibold">
                                        {{ takesAddress() ? 'Username or e-mail' : 'Username' }}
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
                            <Button type="submit" :label="mode === 'new' ? 'Create account and join' : 'Sign in and join'" class="w-100" size="large"
                                    :loading="busy" />
                        </template>
                    </Form>
                    <!-- A directory account cannot be made here -->
                    <template v-if="!isDirectory()">
                        <Button v-if="mode === 'new'" severity="secondary" text label="I already have an account" data-have-account
                                :disabled="busy" @click="show('signin', takesAddress() ? invitation.email : '')" />
                        <Button v-else severity="secondary" text label="I have no account" data-no-account :disabled="busy" @click="show('new')" />
                    </template>
                </div>
            </div>

            <LegalLinks class="invite-legal" />
        </div>
    </div>
</template>

<script setup>
/**
 * InvitePage - the page a person opens from an invitation link (features/team/useInvitationVisit says what it does). It
 * has no header: there is nothing of the Hub to go to before the person joined.
 */
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import Button from 'primevue/button';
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
    state, mode, invitation, question, busy, formError, notice, fieldErrors, unavailable, failure, signInName, newUserName,
    isDirectory, takesAddress, accept, confirm, send, retry, show, useAnotherAccount, goToOrganizations, dismissQuestion
} = useInvitationVisit();

setTitle('Invitation');

// The customer's brand takes the page, also for a person who is signed in: the invitation is the customer's page. The
// colours, the title and the icon follow it (libs/branding/startPageBrand)
const ownBrand = computed(() => invitation.value?.brand ?? null);
const scope = inviteScope(useRoute().params.token);
watch(ownBrand, brand => setPageBrand(scope, brand, { signedInToo: true }), { immediate: true });
const logos = computed(() => (ownBrand.value ? brandLogos(ownBrand.value) : headerLogos()));
const appName = computed(() => (ownBrand.value ? ownBrand.value.name : /** @type {any} */ (globalThis).HubOptions?.appName ?? ''));
// A customer's logo has its name written beside it
const logoAlt = computed(() => (ownBrand.value ? '' : appName.value || 'DroneDB'));
const passwordPolicy = computed(() => reg.features.value(Features.PASSWORD_POLICY));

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
    justify-content: center;
    min-height: 100%;
    padding-top: clamp(1rem, 8vh, 8rem);
    text-align: center;
}

.invite-box {
    width: 100%;
    max-width: var(--ddb-login-max-width);
    padding: 0 var(--ddb-spacing-lg) var(--ddb-spacing-lg);
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
    /* The page scrolls: the box is as tall as its content */
    height: max-content;
}

.invite-brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--ddb-spacing-sm);
}

.invite-brand img {
    max-width: 100%;
    max-height: 3rem;
}

.invite-app-name {
    font-size: var(--ddb-font-size-lg);
    font-weight: 700;
}

.invite-box h1 {
    margin: 0;
    overflow-wrap: anywhere;
}

.invite-message h1 {
    font-size: var(--ddb-font-size-md);
}

.invite-join,
.invite-message,
.invite-actions,
.invite-question,
.invite-form {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.invite-form {
    text-align: left;
}

.invite-who {
    margin: 0;
    overflow-wrap: anywhere;
}

.invite-organizations {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow-wrap: anywhere;
}

.invite-level-text {
    display: block;
    color: var(--ddb-text-muted);
}

.invite-text {
    text-align: left;
    overflow-wrap: anywhere;
}
</style>
