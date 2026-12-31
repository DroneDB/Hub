// @ts-check
/**
 * The brand the page shows: the installation's (HubOptions), or the one of a customer.
 *
 * A customer's brand comes from two places. On the custom subdomain of a customer the features name it (`site`) and it
 * holds everywhere. Elsewhere a page says it (libs/branding/pageBrand.js). It applies only to the address it was said
 * for, and only to a visitor: somebody who is signed in works in the Hub, not on the customer's page (an invitation is the
 * customer's page for them too). An embedded view does not change.
 */
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { brandLogos, headerLogos, installationVersion } from '@/libs/hubBranding';
import { pageAnswer } from '@/libs/branding/pageBrand';
import { useAuthStore } from './auth';

export const useBrandStore = defineStore('brand', () => {
    // The scope of the address on show (follow); null until a router says
    const scope = ref(/** @type {string|null} */ (null));
    const embedded = ref(false);

    /** The options of the installation, read again when the features are. */
    const installation = computed(() => {
        installationVersion.value;
        return /** @type {Record<string, any>} */ (/** @type {any} */ (globalThis).HubOptions ?? {});
    });

    const site = computed(() => {
        const auth = useAuthStore();
        auth.featuresVersion;
        return /** @type {import('@/libs/branding/pageBrand').Brand|null} */ (reg.features?.value(Features.SITE) ?? null);
    });

    // What a page said of the address on show
    const said = computed(() => (pageAnswer.value && pageAnswer.value.scope === scope.value ? pageAnswer.value : null));

    /** The brand of a customer that the page shows, null for the installation's. */
    const brand = computed(() => {
        if (embedded.value) return null;
        if (site.value) return site.value;
        const page = said.value;
        if (!page || (useAuthStore().isLoggedIn && !page.signedInToo)) return null;
        return page.brand;
    });

    /** A visitor is on a dataset that can have the brand of a customer: only its root entry says which brand it is. */
    const asks = computed(() => {
        const auth = useAuthStore();
        auth.featuresVersion;
        // A server without brands of customers has nothing to wait for
        return !!reg.features?.value(Features.BRANDING) && !embedded.value && !site.value && !auth.isLoggedIn
            && scope.value !== null && !scope.value.startsWith('invite:');
    });

    /** The first read of the brand runs: a header drawn now could be the wrong one. */
    const pending = computed(() => asks.value && !said.value);

    /** The brand could not be read: the page works, and names nobody until a later read says whose it is. */
    const unnamed = computed(() => asks.value && !!said.value?.failed);

    /** The logos and the name of the header: the customer's, or the installation's. */
    const header = computed(() => {
        const own = brand.value;
        if (own) return { logos: brandLogos(own), name: own.name };
        const options = installation.value;
        return { logos: headerLogos(options), name: options.appName !== undefined ? options.appName : null };
    });

    /** @param {string|null} value */
    function setScope(value) {
        scope.value = value;
    }

    /** @param {boolean} value */
    function setEmbedded(value) {
        embedded.value = value;
    }

    return { brand, pending, unnamed, header, setScope, setEmbedded };
});
