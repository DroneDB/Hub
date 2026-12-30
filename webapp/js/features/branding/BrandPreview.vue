<template>
    <section class="brand-preview" aria-labelledby="brand-preview-title">
        <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
            <h2 id="brand-preview-title" class="m-0">Preview</h2>
            <SelectButton v-if="complete" v-model="theme" :options="THEMES" option-label="label" option-value="value" :allow-empty="false"
                          size="small" aria-label="Theme of the preview" />
        </div>

        <p v-if="!complete" class="brand-preview-empty" data-empty>Add a name and a logo to see your pages.</p>

        <!-- A drawing of a page, not controls: the colours are those of the theme chosen above -->
        <div v-else class="brand-page" :style="colours" :data-theme="theme">
            <div class="brand-page-header">
                <span class="brand-page-logo">
                    <img :src="logo" alt="">
                    <strong class="brand-page-name">{{ name }}</strong>
                </span>
                <span v-if="poweredBy" class="brand-page-muted brand-page-powered">Powered by <strong>DroneDB</strong></span>
                <span class="brand-page-muted">Download</span>
                <span class="brand-page-button">Sign In</span>
            </div>
            <div class="brand-page-body">
                <span class="brand-page-muted">North Quarry / <strong class="brand-page-text">December survey</strong></span>
                <div class="brand-page-file">
                    <span class="brand-page-thumbnail" aria-hidden="true"><i class="fa-regular fa-map" /></span>
                    <span class="brand-page-details">
                        <strong>orthophoto.tif</strong>
                        <span class="brand-page-muted">Orthophoto, 5.0 cm per pixel</span>
                        <span class="brand-page-button">Open the map</span>
                        <span class="brand-page-link">Show all files</span>
                    </span>
                </div>
            </div>
        </div>
    </section>
</template>

<script setup>
/**
 * BrandPreview - how the header and a shared page look with a brand, in the light and in the dark theme, before it is
 * saved.
 */
import { computed, ref, watch } from 'vue';
import SelectButton from 'primevue/selectbutton';
import { brandColors, isAccentColor, SURFACES } from '@/libs/branding/accent';
import { currentScheme } from '@/libs/colorScheme';
import { DEFAULT_ACCENT } from './useBrandForm';

defineOptions({ name: 'BrandPreview' });

const THEMES = [{ label: 'Light', value: 'light' }, { label: 'Dark', value: 'dark' }];

const props = defineProps({
    name: { type: String, default: '' },
    logoUrl: { type: String, default: null },
    logoDarkUrl: { type: String, default: null },
    accentColor: { type: String, required: true },
    poweredBy: { type: Boolean, default: false }
});

const theme = ref(/** @type {'light'|'dark'} */ (currentScheme()));
const complete = computed(() => !!(props.name.trim() && props.logoUrl));
const logo = computed(() => (theme.value === 'dark' && props.logoDarkUrl) || props.logoUrl);

// The last value that was a colour: a half-typed one does not repaint the preview
const accent = ref(DEFAULT_ACCENT);
watch(() => props.accentColor, value => { if (isAccentColor(value)) accent.value = value; }, { immediate: true });
const colours = computed(() => {
    const brand = brandColors(accent.value);
    const shades = brand[theme.value];
    const surface = SURFACES[theme.value];
    return {
        '--preview-page': surface.page,
        '--preview-ground': surface.ground,
        '--preview-text': surface.text,
        '--preview-muted': surface.muted,
        '--preview-border': surface.border,
        '--preview-fill': brand.accent,
        '--preview-on-fill': brand.onFill,
        '--preview-edge': shades.edge,
        '--preview-link': shades.text
    };
});
</script>

<style scoped>
.brand-preview {
    min-width: 0;
}

.brand-preview-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 18rem;
    margin: 0;
    padding: var(--ddb-spacing-lg);
    text-align: center;
    color: var(--ddb-text-muted);
    border: var(--ddb-border-width) dashed var(--ddb-border-medium);
    border-radius: var(--ddb-radius-md);
}

.brand-page {
    overflow: hidden;
    color: var(--preview-text);
    background: var(--preview-ground);
    border: var(--ddb-border-width) solid var(--ddb-border-medium);
    border-radius: var(--ddb-radius-md);
    font-size: var(--ddb-font-size-ui);
}

.brand-page-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    padding: var(--ddb-spacing-md) var(--ddb-spacing-lg);
    background: var(--preview-page);
    border-bottom: var(--ddb-border-width) solid var(--preview-border);
}

.brand-page-logo {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    min-width: 0;
    margin-right: auto;
}

.brand-page-logo img {
    max-width: 8rem;
    height: 1.75rem;
    object-fit: contain;
}

.brand-page-name {
    font-size: var(--ddb-font-size-base);
    overflow-wrap: anywhere;
}

.brand-page-muted {
    color: var(--preview-muted);
}

.brand-page-powered {
    font-size: var(--ddb-font-size-sm);
}

.brand-page-text {
    color: var(--preview-text);
}

.brand-page-button {
    display: inline-block;
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    font-weight: 600;
    color: var(--preview-on-fill);
    background: var(--preview-fill);
    border: var(--ddb-border-width) solid var(--preview-edge);
    border-radius: var(--ddb-radius-md);
}

.brand-page-body {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-lg);
    padding: var(--ddb-spacing-lg);
}

.brand-page-file {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ddb-spacing-lg);
}

.brand-page-thumbnail {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 1 14rem;
    min-height: 9rem;
    font-size: var(--ddb-font-size-xl);
    color: var(--preview-muted);
    border: var(--ddb-border-width) solid var(--preview-border);
    border-radius: var(--ddb-radius-md);
}

.brand-page-details {
    display: flex;
    flex: 1 1 10rem;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ddb-spacing-sm);
}

.brand-page-link {
    color: var(--preview-link);
    text-decoration: underline;
}
</style>
