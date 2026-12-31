// @ts-check
/**
 * startPageBrand - keeps the colours, the title and the icon of the page in step with the brand the page shows
 * (stores/brand.js), and tells that store which address is on show. For the life of the page, made at boot.
 */
import { watch } from 'vue';
import { brandScope } from './pageBrand';
import { applyPageIcon, BLANK_ICON, installationVersion } from '@/libs/hubBranding';
import { setTitleBrand } from '@/libs/utils';
import { applyBrandTheme } from './brandTheme';

/**
 * @param {ReturnType<typeof import('@/stores/brand').useBrandStore>} store
 * @param {import('vue-router').Router} router
 * @param {{ embed: boolean }} ctx
 * @returns {() => void}  stops following
 */
export function startPageBrand(store, router, { embed }) {
    store.setEmbedded(embed);
    const stops = [
        watch(() => brandScope(router.currentRoute.value), scope => store.setScope(scope), { immediate: true }),
        // The installation too: its options were read again, and their title and icon are on the page now
        watch([() => store.brand, () => store.pending || store.unnamed, installationVersion], ([brand, unknown]) => {
            applyBrandTheme(brand?.accentColor);
            // While the brand is not known, neither the title nor the icon of the tab names anybody
            setTitleBrand(brand?.name ?? null, unknown);
            applyPageIcon(unknown ? BLANK_ICON : brand?.iconUrl ?? null);
        }, { immediate: true })
    ];
    return () => stops.forEach(stop => stop());
}
