<template>
    <Window id="share-embed" :title="windowTitle" modal fixed-size size-class="dialog-xl" @close="$emit('close')">
        <div class="content">
            <Message v-model="error" no-dismiss />
            <LoadingSpinner v-if="loading" />
            <template v-else>
                <div class="share-type">
                    <label for="share-mode" class="me-2 fw-semibold">Share: </label>
                    <Select id="share-mode" v-model="shareMode" :options="shareModeGroups"
                            option-label="label" option-value="value" option-disabled="disabled"
                            option-group-label="label" option-group-children="items"
                            style="min-width: 9rem;">
                        <!-- A method this item cannot use is greyed out, with the reason under it (once under the group when all of it is out for one reason) -->
                        <template #optiongroup="{ option }">
                            <div>{{ option.label }}</div>
                            <div v-if="option.reason" class="share-mode-reason" data-testid="share-mode-group-reason">{{ option.reason }}</div>
                        </template>
                        <template #option="{ option }">
                            <div>
                                <div>{{ option.label }}</div>
                                <div v-if="option.reason" class="share-mode-reason" data-testid="share-mode-reason">{{ option.reason }}</div>
                            </div>
                        </template>
                    </Select>
                    <Button v-if="hintsService" severity="secondary" text icon="fa-solid fa-circle-question"
                            title="How to use this service" aria-label="How to use this service" class="ms-1" @click="hintsOpen = true" />
                </div>

                <!-- QGIS (legacy single-entry mode) -->
                <div v-if="shareMode === 'qgis'" class="mt-3">
                    <template v-if="qgisUrl">
                        <MessageBox v-if="!error" severity="info">
                            <strong>From QGIS</strong>
                            <div v-if="typeIs('POINTCLOUD')">
                                Layer <i class="fa-solid fa-arrow-right" /> Add Point Cloud Layer <i
                                    class="fa-solid fa-arrow-right" /> Source Type Protocol: HTTP(s) <i
                                    class="fa-solid fa-arrow-right" /> copy/paste the URL below.
                            </div>
                            <div v-if="typeIs('GEORASTER')">
                                Layer <i class="fa-solid fa-arrow-right" /> Add Raster Layer <i
                                    class="fa-solid fa-arrow-right" /> Source Type Protocol: HTTP(s) <i
                                    class="fa-solid fa-arrow-right" /> copy/paste the URL below.
                            </div>
                            <div v-if="typeIs('VECTOR')" data-testid="qgis-steps-vector">
                                Layer → Add Layer → Add Vector Layer → Source Type Protocol: HTTP(S) → paste the URL below (GeoPackage).
                            </div>
                            <div v-if="!hasQgisSteps" data-testid="qgis-steps-generic">
                                Layer → Add Layer → choose the layer type that matches this file → Source Type Protocol: HTTP(S) → paste the URL below.
                            </div>
                            <div v-if="needsAuth" class="auth-note">
                                <i class="fa-solid fa-lock" /> For Authentication choose Basic and use your username and password.
                            </div>
                        </MessageBox>
                        <UrlRow :value="qgisUrl" label="QGIS URL" :copy-icon="copyIcon" @copy="copyToClipboard(qgisUrl)" />
                    </template>
                </div>

                <!-- A Private dataset: its addresses work for its members only. Who may edit it sends a share link instead
                     (the Link method), or makes it Unlisted -->
                <div v-else-if="needsAuth && shareMode" class="mt-3">
                    <p v-if="!canManage" class="m-0" data-testid="share-members-only">This dataset is Private: only its members can open its address.</p>
                    <ShareLinkActions v-else-if="shareMode === 'link'" :dataset="dataset" :item="shareItem" @make-unlisted="makeUnlisted" />
                    <MakeUnlistedPrompt v-else @make-unlisted="makeUnlisted" />
                </div>

                <!-- Link / Embed / TMS (Standard methods: a folder, a view and a report have Link only) -->
                <div v-else-if="shareMode === 'link' || shareMode === 'tms' || shareMode === 'embed'" class="mt-3">
                    <template v-if="legacyUrl">
                        <template v-if="shareMode === 'embed'">
                            <div class="share-embed-row">
                                <Textarea readonly :model-value="legacyUrl" aria-label="Embed code"
                                          class="share-textarea" @click="copyToClipboard(legacyUrl)" />
                                <Button title="Copy to clipboard" aria-label="Copy to clipboard" :icon="copyIcon"
                                        text @click="copyToClipboard(legacyUrl)" />
                            </div>
                            <div class="embed-help" data-testid="share-embed-help">{{ EMBED_HELP }}</div>
                        </template>
                        <template v-else>
                            <UrlRow :value="legacyUrl" label="Share link" :copy-icon="copyIcon" @copy="copyToClipboard(legacyUrl)" />
                            <p v-if="siteNote" class="site-note" data-testid="share-site-note">{{ siteNote }}</p>
                            <div v-if="canViewerOnly" class="viewer-only-option">
                                <label class="viewer-only-label">
                                    <input v-model="viewerOnly" type="checkbox" data-testid="share-viewer-only">
                                    <span>Viewer only</span>
                                </label>
                                <div class="viewer-only-help" data-testid="share-viewer-only-help">{{ VIEWER_ONLY_HELP }}</div>
                            </div>
                        </template>
                    </template>
                </div>

                <!-- OGC modes (WMS/WMTS/WFS/WCS/OGC API) -->
                <div v-else-if="currentOgcService" class="mt-3">
                    <div v-for="row in ogcRows" :key="row.label">
                        <div class="ogc-row-label">{{ row.label }}</div>
                        <UrlRow :value="row.url" :label="row.label" :copy-icon="copyIcon" @copy="copyToClipboard(row.url)" />
                    </div>
                </div>
            </template>

            <div class="share-footer">
                <!-- The links made while the dataset was Private still exist: an editor finds them here (with a Private
                     dataset the button is in the choices above) -->
                <ManageLinksButton v-if="canManage && !needsAuth" :dataset="dataset" :item="shareItem" />
                <Button class="ms-auto" severity="secondary" label="Close" @click="$emit('close')" />
            </div>
        </div>

        <OgcUsageHints v-if="hintsOpen && hintsService" :service="hintsService"
                       :url="primaryHintUrl" @close="hintsOpen = false" />

        <!-- The question asked before the dataset becomes Unlisted -->
        <DialogHost :dialogs="dialogs" />
    </Window>
</template>

<script>
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Window from '@/components/HubWindow';
import Message from '@/components/HubMessage';
import MessageBox from '@/components/MessageBox.vue';
import Button from 'primevue/button';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import ddb from 'ddb';

import { defaultViewFor } from '@/libs/openItemDefaults';
import { viewerUrl, VIEWER_ONLY_HELP } from '@/libs/views/viewLinks';
import { datasetUrl } from '@/libs/dataset/datasetLinks';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { siteAddress, sharedOrigin } from '@/libs/branding/sharedOrigin';
import { hostOf, mainAddress } from '@/libs/branding/site';
import { buildOgcShareUrls, OGC_SHARE_MODES, streamableArtifactRole } from '@/libs/ogcShareUrls';
import OgcUsageHints from './OgcUsageHints.vue';
import MakeUnlistedPrompt from './MakeUnlistedPrompt.vue';
import ShareLinkActions from '@/features/share/ShareLinkActions.vue';
import ManageLinksButton from '@/features/share/ManageLinksButton.vue';
import { fileShareItem, folderPathOf } from '@/libs/shareLinks/shareItems';
import { isPrivateVisibility } from '@/libs/visibility';
import { can, permissionsOf } from '@/libs/datasetPermissions';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useVisibilityChange } from '@/composables/useVisibilityChange';
import UrlRow from './ShareUrlRow.vue';
import { useCopyText } from '@/composables/useCopyText';

// Under the embed code: where the code works. A page with the code that is saved and opened as a file (file://) is
// not a page served over http(s), and its frame stays empty
const EMBED_HELP = 'The page with this code must be served over http or https. A page opened as a file from your disk does not show the embed.';

const LEGACY_MODES = [
    { value: 'link',  label: 'Link' },
    { value: 'embed', label: 'Embed' },
    { value: 'tms',   label: 'TMS (Tile Map Service)' },
    { value: 'qgis',  label: 'QGIS' }
];

// The one Standard method a folder, a saved view and a report have: their address
const ADDRESS_MODE = 'link';

// What the title calls the item of a page; a file and a folder are named by their own
const PAGE_NOUNS = { view: 'View ', report: 'Report ' };

// Why a Standard method cannot share this file: it is greyed out in the list with this under it
const LEGACY_REASONS = {
    embed: 'Only a file that opens in a viewer can be embedded.',
    tms: 'TMS is only available for GeoRaster, Point Cloud and GeoImage entries.',
    qgisNotStreamable: 'This file cannot be streamed directly into QGIS: download it instead.',
    qgisNotBuilt: 'Available once the file is built.'
};

// The types whose tiles the TMS address serves
const TMS_TYPES = [ddb.entry.type.GEORASTER, ddb.entry.type.POINTCLOUD, ddb.entry.type.GEOIMAGE];

/**
 * A group of the Share list. When every method of it is out for the same reason, the reason is said once,
 * under the group name, instead of under each method.
 */
function shareModeGroup(label, items) {
    const reasons = new Set(items.map(i => i.disabled ? i.reason : null));
    if (items.length > 1 && reasons.size === 1 && !reasons.has(null)) {
        const [reason] = reasons;
        return { label, reason, items: items.map(i => ({ ...i, reason: '' })) };
    }
    return { label, reason: '', items };
}

export default {
    components: { LoadingSpinner,
        Window, Message, MessageBox, Button, Select, Textarea, OgcUsageHints, UrlRow, MakeUnlistedPrompt, ShareLinkActions, ManageLinksButton, DialogHost
    },
    props: {
        // The file or folder to share, { path, entry }: a folder shares its OGC services
        file: { type: Object, default: null },
        // Instead of a file, a page of the dataset (a saved view, a report, the file the map links to), whose only method
        // is its address: { dataset, item } with the item of libs/shareLinks/shareItems
        page: { type: Object, default: null }
    },
    emits: ['close'],
    setup() {
        const { copy, copied } = useCopyText();
        // Making the dataset Unlisted asks first and goes through the one visibility change of the Hub
        const dialogs = useDialogs();
        const changeVisibility = useVisibilityChange(useConfirm(dialogs));
        return { copy, copied, VIEWER_ONLY_HELP, EMBED_HELP, dialogs, changeVisibility };
    },
    data() {
        return {
            loading: true,
            error: "",
            needsAuth: false,
            // The user may edit the dataset: its share links, and its visibility
            canManage: false,
            changing: false,
            buildUrl: null,
            shareMode: null,
            entry: null,
            dataset: null,
            hintsOpen: false,
            // Off every time the window opens: a link that hides the Hub is the exception
            viewerOnly: false
        };
    },
    computed: {
        copyIcon() {
            return this.copied ? 'fa-solid fa-check' : 'fa-regular fa-copy';
        },
        scope() {
            if (this.page) return 'page';
            return ddb.entry.isDirectory(this.file.entry) ? 'folder' : 'entry';
        },
        // What a share link opens first
        shareItem() {
            return this.page ? this.page.item : fileShareItem(this.dataset, this.file.entry);
        },
        // Names the item, so a wrong target is seen: 'Share odm_orthophoto.tif', 'Share Folder images'
        windowTitle() {
            if (this.page) return `Share ${PAGE_NOUNS[this.page.item.kind] ?? ''}${this.page.item.name}`.trim();
            const name = ddb.pathutils.basename(this.file.entry.path || '');
            if (this.scope === 'folder') return name ? `Share Folder ${name}` : 'Share Folder';
            return name ? `Share ${name}` : 'Share / Embed';
        },
        // The origin of the addresses given: the site of the dataset when it has one
        baseUrl() {
            return sharedOrigin(this.dataset);
        },
        // Beside a link that leads to the customer's site, when it has one
        siteNote() {
            if (!siteAddress(this.dataset) || this.shareMode !== 'link') return '';
            const main = mainAddress();
            return `People see this page with your brand.${main && main !== this.baseUrl ? ` Links to ${hostOf(main)} also work.` : ''}`;
        },
        org() { return this.$route.params.org; },
        ds()  { return this.$route.params.ds;  },
        // Relative to the dataset. The root of the tree has the ddb:// address of the dataset as its path: it is no folder
        folderPath() {
            if (this.scope !== 'folder') return null;
            return folderPathOf(this.file.entry) || null;
        },
        // The canonical address of the folder; the dataset's own address for the root
        folderUrl() {
            return datasetUrl({ org: this.org, ds: this.ds }, { folder: this.folderPath || '', baseUrl: this.baseUrl });
        },
        ogcUrls() {
            if (!this.dataset || this.scope === 'page') return null;
            return buildOgcShareUrls({
                baseUrl: this.baseUrl,
                org: this.org,
                ds: this.ds,
                scope: this.scope,
                folderPath: this.folderPath,
                entry: this.entry,
                // Undefined from an older server: the helper then assumes 4096 px
                maxWcsCoverageSizePixels: reg.features.value(Features.MAX_WCS_COVERAGE_SIZE_PIXELS) ?? undefined
            });
        },
        // Every method is listed; the ones this file or folder cannot use are greyed out with the reason
        shareModeGroups() {
            const groups = [];
            // A file has every Standard method; the others only a Link to themselves (they have no viewer, tiles or stream)
            const standard = this.scope === 'entry' ? LEGACY_MODES : LEGACY_MODES.filter(m => m.value === ADDRESS_MODE);
            groups.push(shareModeGroup('Standard', standard.map(m => {
                const reason = this.legacyUnsupportedReason(m.value);
                return { ...m, disabled: !!reason, reason };
            })));
            const ogcItems = OGC_SHARE_MODES
                .filter(m => this.ogcUrls && this.ogcUrls[m.service])
                .map(m => {
                    const d = this.ogcUrls[m.service];
                    return { value: m.value, label: m.label, disabled: !d.supported, reason: d.supported ? '' : d.reason };
                });
            if (ogcItems.length) groups.push(shareModeGroup('OGC services', ogcItems));
            return groups;
        },
        currentOgcService() {
            const m = OGC_SHARE_MODES.find(x => x.value === this.shareMode);
            return m ? m.service : null;
        },
        ogcDescriptor() {
            if (!this.currentOgcService || !this.ogcUrls) return null;
            return this.ogcUrls[this.currentOgcService];
        },
        ogcRows() {
            const d = this.ogcDescriptor;
            if (!d || !d.supported) return [];
            const rows = [];
            if (d.capabilities)     rows.push({ label: 'GetCapabilities URL',     url: d.capabilities });
            if (d.landing)          rows.push({ label: 'Landing page',            url: d.landing });
            if (d.collections)      rows.push({ label: 'Collections',             url: d.collections });
            if (d.items)            rows.push({ label: 'Items (sample)',          url: d.items });
            if (d.tilesets)         rows.push({ label: 'Tile sets',               url: d.tilesets });
            if (d.restTileTemplate) rows.push({ label: 'RESTful tile template',   url: d.restTileTemplate });
            if (d.getMap)           rows.push({ label: 'GetMap (sample)',         url: d.getMap });
            if (d.getFeature)       rows.push({ label: 'GetFeature (sample)',     url: d.getFeature });
            if (d.getCoverage)      rows.push({ label: 'GetCoverage (sample)',    url: d.getCoverage });
            return rows;
        },
        primaryHintUrl() {
            return this.ogcRows.length ? this.ogcRows[0].url : '';
        },
        hintsService() {
            return this.currentOgcService;
        },
        defaultView() {
            return this.entry ? defaultViewFor(this.entry) : null;
        },
        // The option is for the link of a file that opens in a viewer; the download address and a folder's address have no Hub to hide
        canViewerOnly() {
            return this.scope === 'entry' && this.shareMode === 'link' && !!this.defaultView;
        },
        legacyUrl() {
            return this.legacyUrlOf(this.shareMode);
        },
        // Types with their own QGIS steps in the template; any other gets the generic hint
        hasQgisSteps() {
            return ['POINTCLOUD', 'GEORASTER', 'VECTOR'].some(t => this.typeIs(t));
        },
        qgisUrl() {
            if (this.scope !== 'entry' || this.shareMode !== 'qgis' || !this.buildUrl) return '';
            return this.baseUrl + this.buildUrl;
        }
    },
    async mounted() {
        try {
            const dataset = this.page ? this.page.dataset : ddb.utils.datasetPathFromUri(this.file.path)[0];
            this.dataset = dataset;
            // The root entry says who can open the dataset and whether this user may change that
            const [root] = await dataset.info();
            this.needsAuth = isPrivateVisibility(root?.properties?.meta?.visibility?.data);
            this.canManage = can('dataset.edit', permissionsOf(root));

            if (this.scope === 'entry' && this.file.entry) {
                const entry = dataset.Entry(this.file.entry);
                this.entry = entry;
                // A missing artifact (not built yet) only disables the QGIS mode
                const role = streamableArtifactRole(entry.type);
                if (role) this.buildUrl = entry.findArtifact(role);
            }

            this.shareMode = this.pickDefaultMode();
        } catch (e) {
            this.error = e.message;
        }
        this.loading = false;
    },
    methods: {
        pickDefaultMode() {
            // Link is the first method of the list, for a file and for a folder
            const first = this.shareModeGroups.flatMap(g => g.items).find(i => !i.disabled);
            return first ? first.value : null;
        },
        // The address a Standard method gives for this file, '' when the method cannot share it
        legacyUrlOf(mode) {
            if (this.scope === 'page') return mode === ADDRESS_MODE ? this.baseUrl + this.page.item.address : '';
            if (this.scope === 'folder') return mode === ADDRESS_MODE ? this.folderUrl : '';
            if (!this.entry) return '';
            const baseUrl = this.baseUrl;
            if (mode === 'link' || mode === 'embed') {
                const view = this.defaultView;
                if (view) {
                    const embed = mode === 'embed';
                    const url = viewerUrl({
                        baseUrl, org: this.org, ds: this.ds, path: this.entry.path, view,
                        // The frame is always the viewer alone
                        viewerOnly: embed || this.viewerOnly
                    });
                    if (embed) {
                        return `<iframe frameborder="0" width="600" height="400" allowfullscreen mozallowfullscreen="true" webkitallowfullscreen="true" allow="fullscreen" src="${url}"></iframe>`;
                    }
                    return url;
                }
                if (mode === 'link') {
                    return baseUrl + this.dataset.downloadUrl(this.entry.path, { inline: true });
                }
                return '';
            }
            if (mode === 'tms') {
                if (TMS_TYPES.includes(this.entry.type)) {
                    // Handed to other software (QGIS, Leaflet, ...): PNG, which every client reads
                    return baseUrl + this.dataset.tileUrl(this.entry.path, "{z}", "{x}", "{y}", { format: "png" });
                }
            }
            return '';
        },
        // Why a Standard method cannot share this file, '' when it can (Link always can)
        legacyUnsupportedReason(mode) {
            if (mode === 'qgis') {
                if (this.buildUrl) return '';
                return this.entry && streamableArtifactRole(this.entry.type)
                    ? LEGACY_REASONS.qgisNotBuilt : LEGACY_REASONS.qgisNotStreamable;
            }
            if (mode === 'embed') return this.defaultView ? '' : LEGACY_REASONS.embed;
            if (mode === 'tms') return this.entry && TMS_TYPES.includes(this.entry.type) ? '' : LEGACY_REASONS.tms;
            return '';
        },
        copyToClipboard(value) {
            if (value) this.copy(value);
        },
        // The links of a Private dataset work for its members only: sharing them makes the whole dataset Unlisted,
        // which the window asks first (a failure is a toast, and the window stays as it is)
        async makeUnlisted() {
            // The share links are read before the question: a second press must not ask a second time
            if (this.changing) return;
            this.changing = true;
            const changed = await this.changeVisibility(this.dataset, {
                name: this.ds, from: ddb.Visibility.PRIVATE, to: ddb.Visibility.UNLISTED,
                note: 'Every file and folder in it can then be opened with a link, not only this one. You can make it Private again from its visibility in the header.'
            });
            if (changed) this.needsAuth = false;
            this.changing = false;
        },
        typeIs(t) {
            return this.entry && this.entry.type === ddb.entry.type[t];
        }
    }
};
</script>

<style scoped>
.share-footer { display: flex; align-items: center; gap: var(--ddb-spacing-sm); margin-top: var(--ddb-spacing-md); }
.share-type { margin-bottom: 0.75rem; display: flex; align-items: center; }
label { font-weight: bold; }
.auth-note { margin-top: 0.5rem; }
.share-url-row { display: flex; align-items: center; gap: 0.25rem; margin-top: 0.5rem; }
.share-embed-row { display: flex; align-items: center; gap: 0.25rem; margin-top: 0.5rem; }
.share-textarea {
    width: 100%;
    min-height: 5rem;
    font-family: monospace;
    font-size: var(--ddb-font-size-sm);
    margin-top: 0.5rem;
    resize: vertical;
}
.site-note { margin: 0.5rem 0 0; color: var(--ddb-text-secondary); }
.viewer-only-option { margin-top: 0.5rem; }
.viewer-only-label { display: flex; align-items: center; gap: 0.4rem; font-weight: 600; cursor: pointer; }
.viewer-only-help { margin-top: 0.15rem; font-size: var(--ddb-font-size-sm); color: var(--ddb-text-secondary); }
.embed-help { margin-top: 0.25rem; font-size: var(--ddb-font-size-sm); color: var(--ddb-text-secondary); }
/* Under a greyed-out method (or its group): why this file or folder cannot use it */
.share-mode-reason {
    max-width: 24rem;
    white-space: normal;
    font-size: var(--ddb-font-size-sm);
    font-weight: normal;
    color: var(--ddb-text-secondary);
}
.ogc-row-label {
    margin-top: 0.75rem;
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
    font-weight: 600;
}
</style>
