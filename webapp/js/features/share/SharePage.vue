<template>
    <div class="share-page page-scroll">
        <div class="share-box">
            <LoadingSpinner v-if="state === 'opening'" size="lg" />

            <form v-else-if="state === 'password'" ref="form" class="share-form" novalidate aria-labelledby="share-heading"
                  @submit.prevent="send">
                <h1 id="share-heading">Enter the password for this link</h1>
                <div class="share-field">
                    <label for="share-password">Password</label>
                    <PasswordInput v-model="password" name="password" input-id="share-password" autocomplete="current-password"
                                   :invalid="wrong" :readonly="busy" :describedby="message ? 'share-password-message' : ''" />
                    <FieldError id="share-password-message" :message="message" />
                </div>
                <Button type="submit" label="Open" class="w-100" size="large" :loading="busy" :disabled="waiting" />
                <p class="visually-hidden" role="alert">{{ announcement }}</p>
            </form>

            <div v-else-if="state === 'error'" class="share-form">
                <MessageBox severity="error">{{ failure }}</MessageBox>
                <Button label="Try again" icon="fa-solid fa-rotate-right" class="w-100" @click="retry" />
            </div>

            <h1 v-else class="share-message">{{ state === 'ended' ? ENDED_LINK_TEXT : UNKNOWN_LINK_TEXT }}</h1>
        </div>
    </div>
</template>

<script setup>
/**
 * SharePage - the page a visitor opens from a share link (features/share/useShareVisit says what it does). It is the one
 * page that shows the states of a link, and it names neither the dataset nor the organization.
 */
import { nextTick, ref, watch } from 'vue';
import Button from 'primevue/button';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import PasswordInput from '@/components/PasswordInput.vue';
import FieldError from '@/components/FieldError.vue';
import MessageBox from '@/components/MessageBox.vue';
import { setTitle } from '@/libs/utils';
import { ENDED_LINK_TEXT, UNKNOWN_LINK_TEXT, useShareVisit } from './useShareVisit';

defineOptions({ name: 'SharePage' });

const { state, password, busy, wrong, waiting, message, announcement, failure, submit, retry } = useShareVisit();
const form = ref(/** @type {HTMLFormElement|null} */ (null));

setTitle('Shared link');

async function focusField() {
    await nextTick();
    form.value?.querySelector('input')?.focus();
}

// The form arrives with the focus in its field, and keeps it there after an attempt (a click on Open took it)
watch(state, value => { if (value === 'password') void focusField(); });

async function send() {
    await submit();
    await focusField();
}
</script>

<style scoped>
.share-page {
    display: flex;
    justify-content: center;
    min-height: 100%;
    padding-top: clamp(2rem, 18vh, 20rem);
    text-align: center;
}

.share-box {
    width: 100%;
    max-width: var(--ddb-login-max-width);
    padding: 0 var(--ddb-spacing-lg);
}

.share-form {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.share-form h1,
.share-message {
    margin: 0;
    font-size: var(--ddb-font-size-md);
    overflow-wrap: anywhere;
}

.share-field {
    text-align: left;
}

.share-field label {
    display: block;
    margin-bottom: var(--ddb-spacing-xs);
}
</style>
