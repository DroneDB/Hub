// @ts-check
/**
 * The windows of the share links of a dataset, for who manages them. Their code loads the first time one opens: the
 * header and the Share window, which open them, are on every page.
 */
import { lazyComponent } from '@/libs/lazyComponent';

export const ShareLinksWindow = lazyComponent(() => import(/* webpackChunkName: "share-links" */ './ShareLinksWindow.vue'));
export const ShareLinkForm = lazyComponent(() => import(/* webpackChunkName: "share-links" */ './ShareLinkForm.vue'));
