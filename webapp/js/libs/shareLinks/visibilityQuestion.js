// @ts-check
/**
 * The question asked before the visibility of a dataset changes, with what the change means for its share links: an
 * unlisted or public dataset opens by its address, so the password, the end date and the hidden download buttons of a
 * link stop nobody who has that address.
 */
import { Visibility } from 'ddb';
import { countOf } from '@/libs/format';
import { visibilityChangeConfirmation } from '@/libs/visibility';
import { activeLinks } from './linkForm';

const EFFECT = 'anyone with the address of the dataset can then open it without their password and end date';

/**
 * What the question adds for a dataset that gets the visibility `to`, as useConfirm() options; nothing for Private or for
 * a dataset without an active link. Links that cannot be read are not taken to be none.
 * @param {{ getShareLinks: () => Promise<any> }} dataset  the ddb dataset
 * @param {unknown} to
 * @returns {Promise<{ warningTitle?: string, warningMessage?: string }>}
 */
export async function shareLinksWarning(dataset, to) {
    if (Number(to) === Visibility.PRIVATE) return {};
    let count;
    try {
        count = activeLinks(await dataset.getShareLinks()).length;
    } catch (e) {
        console.warn('Cannot read the share links of the dataset:', e);
        return {
            warningTitle: 'The share links of this dataset could not be read',
            warningMessage: `If it has active links, ${EFFECT}, and download buttons that a link hides show again.`
        };
    }
    if (!count) return {};
    return {
        warningTitle: `This dataset has ${countOf(count, 'active share link')}`,
        warningMessage: `${EFFECT[0].toUpperCase()}${EFFECT.slice(1)}. Download buttons that a link hides show again.`
    };
}

/**
 * Asks before the visibility of a dataset changes.
 * @param {(options: any) => Promise<boolean>} confirm  useConfirm(dialogs)
 * @param {{ getShareLinks: () => Promise<any> }} dataset
 * @param {Parameters<typeof visibilityChangeConfirmation>[0]} change
 * @returns {Promise<boolean>}
 */
export async function confirmVisibilityChange(confirm, dataset, change) {
    return confirm({ ...visibilityChangeConfirmation(change), ...await shareLinksWarning(dataset, change.to) });
}
