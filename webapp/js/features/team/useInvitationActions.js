// @ts-check
/**
 * useInvitationActions - Change level, Send again and Cancel of an invitation, for the lists that show them. After each
 * request the lists are read again (`changed`), and a refusal is then shown (`failed`).
 */
import { ref } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { useConfirm } from '@/composables/useConfirm';
import { escapeHtml } from '@/libs/sanitize';
import InvitationLinkDialog from './InvitationLinkDialog.vue';

/**
 * @param {{
 *   dialogs: { open: Function },
 *   notify: { success: Function, warn: Function },
 *   changed: () => unknown,
 *   failed: (message: string) => void
 * }} options
 */
export function useInvitationActions({ dialogs, notify, changed, failed }) {
    const confirm = useConfirm(dialogs);
    // The id of the invitation whose request runs: one at a time
    const busy = ref(/** @type {string|null} */ (null));

    /** @param {import('@/libs/team/people').Invitation} invitation @param {() => Promise<void>} request */
    async function run(invitation, request) {
        if (busy.value !== null) return;
        busy.value = invitation.id;
        let refusal = '';
        try {
            await request();
        } catch (e) {
            refusal = /** @type {any} */ (e)?.message || 'The request failed';
        }
        await changed();
        busy.value = null;
        if (refusal) failed(refusal);
    }

    /** @param {import('@/libs/team/people').Invitation} invitation @param {number} permissions */
    const changeLevel = (invitation, permissions) => run(invitation, async () => {
        await reg.team.changeInvitation(invitation.id, permissions);
        notify.success('Permissions saved', { summary: 'Invitation' });
    });

    /** @param {import('@/libs/team/people').Invitation} invitation */
    const sendAgain = invitation => run(invitation, async () => {
        const answer = await reg.team.sendInvitation(invitation.id);
        if (answer?.acceptUrl) dialogs.open(InvitationLinkDialog, { email: invitation.email, link: answer.acceptUrl });
        else if (answer && !answer.sentAt) notify.warn('The e-mail was not sent. Try Send again later.', { summary: 'Invitation' });
        else notify.success(`Invitation sent to ${invitation.email}`, { summary: 'Invitation' });
    });

    /** @param {import('@/libs/team/people').Invitation} invitation */
    async function cancel(invitation) {
        const organization = invitation.organization.name || invitation.organization.slug;
        const confirmed = await confirm({
            title: 'Cancel invitation',
            message: `Cancel the invitation of <strong>${escapeHtml(invitation.email)}</strong> to <strong>${escapeHtml(organization)}</strong>?`
                + ' The link stops working for this organization.',
            confirmText: 'Cancel invitation',
            cancelText: 'Keep it',
            danger: true
        });
        if (!confirmed) return;
        await run(invitation, async () => {
            await reg.team.cancelInvitation(invitation.id);
            notify.success('Invitation cancelled', { summary: 'Invitation' });
        });
    }

    return { busy, changeLevel, sendAgain, cancel };
}
