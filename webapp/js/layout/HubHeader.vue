<template>
    <header id="header" :class="{ 'brand-pending': brandPending }">
        <!-- Home without a reload: the same place as after sign-in. Not there when the brand of the page could not be read:
             any logo could be the wrong one -->
        <RouterLink v-if="!brandUnnamed" :to="homeTarget" class="logo" :class="{ 'brand-logo': brand }">
            <!-- One banner per colour scheme when they differ: the stylesheet shows the one of the scheme (css/app.scss) -->
            <template v-if="logos">
                <img :class="{ 'scheme-light': logos.dark !== logos.light }" :src="logos.light" :alt="logoAlt">
                <img v-if="logos.dark !== logos.light" class="scheme-dark" :src="logos.dark" :alt="logoAlt">
            </template>
            <template v-else>
                <img v-if="appIconUrl" class="app-icon-img" :src="appIconUrl" alt="">
                <i v-else-if="!brand" class="app-icon" :class="appIcon" />
                <div v-if="appName" class="app-name">{{ appName }}</div>
            </template>
            <!-- A customer's brand is its logo and its name -->
            <span v-if="brand && logos" class="brand-name">{{ brand.name }}</span>
        </RouterLink>

        <!-- The main destinations, always in view; the current one says so (aria-current) -->
        <nav v-if="primaryNav.length > 0" class="primary-nav" aria-label="Main">
            <RouterLink v-for="link in primaryNav" :key="link.id" :to="link.to" class="primary-nav-link" :data-nav="link.id"
                        :title="link.label">
                <i :class="link.icon" aria-hidden="true" /><span class="primary-nav-label">{{ link.label }}</span>
            </RouterLink>
        </nav>

        <!-- Where the user is: organization / dataset, after the Organizations link of the main navigation, which is its
             root; an anonymous visitor has no such link, so the trail has an Organizations crumb.
             The visibility of the dataset follows its name: the dataset page has no title block of its own. Who came by
             a share link reads "Shared with you" there instead -->
        <HubBreadcrumb v-if="params.org" class="header-crumbs" :org="String(params.org)" :ds="params.ds ? String(params.ds) : ''"
                       :home-in-nav="primaryNav.length > 0">
            <template v-if="params.ds" #after>
                <SharedLinkTag v-if="sharedLink && !unavailable" :expires-at="sharedLink.expiresAt" />
                <VisibilityButton v-else :org="String(params.org)" :ds="String(params.ds)" />
            </template>
        </HubBreadcrumb>

        <nav class="right" aria-label="Page actions and account">

            <a v-if="brand?.poweredBy" class="powered-by" href="https://dronedb.app" target="_blank" rel="noopener">
                Powered by <strong>DroneDB</strong>
            </a>

            <!-- The uploads of the dataset page go on while the user is on another page -->
            <UploadIndicator />

            <Button v-if="updateAvailable" class="update-available-btn" size="small" text
                    :title="updateTitle" :aria-label="updateLabel" @click="updateNotesOpen = true">
                <i class="fa-solid fa-circle-arrow-up" aria-hidden="true" />
            </Button>
            <!-- The dataset actions: label, icon, permission, enabled state and what they run come
                 from the explorer's action registry; the header places them -->
            <ActionButton v-if="showDownload && onFilesTab && datasetActions.download.visible" severity="secondary" size="small" text
                          :label="datasetActions.download.label" :disabled="!datasetActions.download.enabled"
                          :disabled-reason="datasetActions.download.disabledReason" @click="datasetActions.download.run()">
                <i :class="datasetActions.download.icon" aria-hidden="true" />
                <span class="header-action-label d-none d-md-inline">{{ SHORT_LABELS.download }}</span>
                <span v-if="selectedFiles.length > 1" style="line-height: 1;" class="ms-1">{{ selectedFiles.length }}</span>
            </ActionButton>
            <ActionButton v-if="showShare && onFilesTab && datasetActions['share-embed'].visible" severity="secondary" size="small" text
                          :label="datasetActions['share-embed'].label" @click="datasetActions['share-embed'].run()">
                <i :class="datasetActions['share-embed'].icon" aria-hidden="true" />
                <span class="header-action-label d-none d-md-inline">{{ SHORT_LABELS['share-embed'] }}</span>
            </ActionButton>
            <ActionButton v-if="showSettings && datasetActions.settings.visible" severity="secondary" size="small" text
                          :label="datasetActions.settings.label" @click="datasetActions.settings.run()">
                <i :class="datasetActions.settings.icon" aria-hidden="true" />
                <span class="header-action-label d-none d-md-inline">{{ SHORT_LABELS.settings }}</span>
            </ActionButton>

            <ConfirmDialog v-if="downloadConfirmOpen"
                           title="Download"
                           :message="downloadConfirmMessage"
                           confirm-text="Download"
                           cancel-text="Cancel"
                           confirm-button-class="primary"
                           @close="handleDownloadConfirmClose" />

            <UpdateNotesDialog v-if="updateNotesOpen && updateInfo" :info="updateInfo" @close="updateNotesOpen = false" />

            <PreferencesDialog v-if="preferencesOpen && loggedIn" :initial-tab="preferencesTab" @close="preferencesOpen = false" />

            <!-- What the storage is, whatever its shape: a quota with its bar (the real percentage), or no quota -->
            <Alert v-if="storageInfoDialogOpen && storageNow" title="Storage Info" @close="handleStorageInfoDialogClose">
                <div class="storage-info-content">
                    <p v-if="storageNow.unlimited" class="storage-unlimited">{{ storageNow.label }}</p>
                    <template v-else>
                        <ProgressBar :value="storageNow.barValue" :show-value="false"
                                     aria-label="Storage used" :aria-valuetext="`${storageNow.percentText} used`"
                                     :pt="{ value: { style: { background: storageNow.color } } }"
                                     class="storage-progress-bar" />
                        <div class="storage-percentage" :style="{ color: storageNow.color }">
                            {{ storageNow.percentText }}
                        </div>
                        <table style="width: 100%; margin-bottom: 0; margin-top: 1rem; color: var(--ddb-text-secondary);">
                            <thead><tr>
                                <th><b>Total</b></th>
                                <th><b>Used</b></th>
                                <th><b>Free</b></th>
                            </tr></thead>
                            <tbody><tr>
                                <td>{{ storageNow.totalText }}</td>
                                <td>{{ storageNow.usedText }}</td>
                                <td>{{ bytes(storageNow.free) }}</td>
                            </tr></tbody>
                        </table>
                        <MessageBox v-if="storageNow.message" :severity="storageNow.severity === 'over' ? 'error' : 'warn'" size="small" class="mt-2">
                            {{ storageNow.message }}
                        </MessageBox>
                    </template>
                </div>
            </Alert>

            <!-- A visitor who is not signed in has no user menu: the theme switch and the legal pages open from their own button -->
            <template v-if="!loggedIn">
                <Button class="theme-button" severity="secondary" size="small" text :title="visitorMenuName" :aria-label="visitorMenuName"
                        aria-haspopup="dialog" :aria-expanded="visitorMenuOpen" @click="toggleVisitorMenu">
                    <i :class="themeIcon" aria-hidden="true" />
                </Button>
                <Popover ref="visitorMenu" :aria-label="hasLegalLinks ? 'Theme and legal pages' : 'Theme'"
                         @show="visitorMenuOpen = true" @hide="visitorMenuOpen = false">
                    <div class="visitor-menu">
                        <ThemeSwitch />
                        <LegalLinks />
                    </div>
                </Popover>
            </template>
            <!-- Not on Login itself: there it would start again without the page to come back to -->
            <Button v-if="!loggedIn && !onLoginRoute" size="small" title="Sign In" aria-label="Sign In" @click="login">
                <i class="fa-solid fa-lock" /><span class="d-none d-sm-inline ms-1">Sign In</span>
            </Button>
            <!-- The user, named from md up, and the role of an administrator -->
            <Button v-else-if="loggedIn" class="user-menu-button" severity="secondary" size="small" text
                    :title="username" :aria-label="`Account menu for ${username}`" aria-haspopup="true" :aria-expanded="menuOpen"
                    aria-controls="user_menu" @click="toggleUserMenu">
                <i class="fa-solid fa-user" aria-hidden="true" />
                <span class="user-name d-none d-md-inline">{{ username }}</span>
                <span v-if="isAdmin" class="user-role d-none d-md-inline">Admin</span>
            </Button>
            <Menu id="user_menu" ref="userMenu" :model="userMenuItems" :popup="true" :pt="userMenuPt" @show="menuOpen = true" @hide="onMenuHide">
                <template #item="{ item, props, label }">
                    <!-- The Theme row: a press on the switch changes the theme and leaves the menu open (ThemeSwitch in-menu) -->
                    <div v-if="item.themeSwitch" v-bind="props.action" class="user-menu-theme-row">
                        <span v-bind="props.icon" />
                        <span v-bind="props.label">{{ label }}</span>
                        <ThemeSwitch in-menu class="user-menu-theme-switch" />
                    </div>
                    <a v-else v-bind="props.action" :href="item.url" :target="item.target" :rel="item.rel">
                        <span v-if="item.icon" v-bind="props.icon" />
                        <span v-bind="props.label">{{ label }}</span>
                    </a>
                </template>
            </Menu>
        </nav>

        <ShareEmbed v-if="shareFile" :file="shareFile" @close="handleCloseShareEmbed" />
    </header>
</template>

<script>
import { utils } from 'ddb';
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import Alert from '@/components/HubAlert';
import ActionButton from '@/components/ActionButton.vue';
import HubBreadcrumb from '@/components/HubBreadcrumb.vue';
import VisibilityButton from '@/components/VisibilityButton.vue';
import SharedLinkTag from '@/layout/SharedLinkTag.vue';
import UploadIndicator from '@/layout/UploadIndicator.vue';
import ConfirmDialog from '@/components/ConfirmDialog';
import ShareEmbed from '@/features/dataset/ShareEmbed.vue';
import { lazyComponent } from '@/libs/lazyComponent';
import { xAuthSignOut } from '@/libs/api/xauth';
import { bytesToSize } from '@/libs/utils';
import { storageUsage } from '@/libs/storageUsage';
import emitter from '@/libs/eventBus';
import Button from 'primevue/button';
import Menu from 'primevue/menu';
import Popover from 'primevue/popover';
import ThemeSwitch from '@/components/ThemeSwitch.vue';
import ProgressBar from 'primevue/progressbar';
import LegalLinks from '@/components/LegalLinks.vue';
import { legalLinks } from '@/libs/legalLinks';
import { maySeePeople } from '@/libs/team/access';
import MessageBox from '@/components/MessageBox.vue';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { useUpdateCheck } from '@/composables/useUpdateCheck';
import { mapState } from 'pinia';
import { isNavigationFailure, NavigationFailureType } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { homeLocation, loginLocation, PREFERENCES_QUERY } from '@/libs/authRoutes';
import { currentLocation, currentPath } from '@/libs/routeQuery';
import { downloadFromDataset, notifyDownloadError, needsConfirm, confirmMessage } from '@/libs/datasetDownloads';
import { describeSelection, selectionSize } from '@/libs/dataset/selection';
import { resolveAction } from '@/libs/dataset/explorerActions';
import { permissionsOf } from '@/libs/datasetPermissions';
import { userMenuItems, primaryNavItems } from '@/libs/userMenuItems';
import { useChoicePreference } from '@/composables/usePreference';
import { PREF } from '@/libs/preferences';
import { APPEARANCES, stepAppearance } from '@/libs/colorScheme';
import { useBrandStore } from '@/stores/brand';
import { currentSite, ownsSite } from '@/libs/branding/site';
import { maySeeBranding } from '@/libs/branding/access';
import { myOrganizationSlug } from '@/libs/defaultOrganization';

// The dataset actions of the header, in the registry (libs/dataset/explorerActions.js)
const HEADER_ACTIONS = Object.freeze(['download', 'share-embed', 'settings']);
// What each shows beside its icon from md up; the accessible name stays the registry's label
// ('Download entire dataset' contains 'Download')
const SHORT_LABELS = Object.freeze({ download: 'Download', 'share-embed': 'Share', settings: 'Settings' });
// The keys that move the theme on the Theme row of the user menu, and by how many choices
const THEME_KEYS = Object.freeze({ ArrowLeft: -1, ArrowRight: 1, Enter: 1, NumpadEnter: 1, Space: 1 });

// Opened from the user menu only: its code loads the first time it is shown
// Lazy: the release notes need the markdown renderer, which only admins who open them should load
const UpdateNotesDialog = lazyComponent(() => import(/* webpackChunkName: "admin" */ '@/features/admin/UpdateNotesDialog.vue'));
const PreferencesDialog = lazyComponent(() => import(/* webpackChunkName: "account" */ '@/features/account/PreferencesDialog.vue'));

export default {
    name: 'HubHeader',
    components: {
        ActionButton,
        HubBreadcrumb,
        VisibilityButton,
        SharedLinkTag,
        UploadIndicator,
        Alert,
        ConfirmDialog,
        ShareEmbed,
        UpdateNotesDialog,
        PreferencesDialog,
        Button,
        Menu,
        Popover,
        ThemeSwitch,
        ProgressBar,
        MessageBox,
        LegalLinks
    },
    // The versions of the software that runs (from /sys/features, provided by main.js), for the administrator's menu
    inject: { versions: { from: 'versions', default: () => ({}) } },
    setup() {
        const { runHeavyTask } = useHeavyTask();
        const { updateInfo, updateAvailable, enabled: updateCheckActive, load: loadUpdateInfo } = useUpdateCheck();
        // The theme of this device (libs/colorScheme.js applies it): the Theme row of the menu names it, its keys change it
        const appearance = useChoicePreference(PREF.APPEARANCE);
        return { runHeavyTask, updateInfo, updateAvailable, updateCheckActive, loadUpdateInfo, SHORT_LABELS, appearance };
    },
    data: function () {

        return {
            params: this.$route.params,
            // Where the dataset actions go (a dataset page); who may use them is the registry's rule
            showDownload: !!this.$route.params.ds,
            showShare: !!this.$route.params.ds,
            isDownloading: false,
            downloadConfirmOpen: false,
            // The size of a selection with a folder, read while the question is open (null: not yet)
            downloadSize: null,
            downloadSizeFailed: false,
            // Stops that reading when the question closes
            stopSizeReading: null,
            storageInfo: null,
            storageInfoDialogOpen: false,
            // The user menu is open (aria-expanded of its button)
            menuOpen: false,
            // "My datasets" is reading the organizations
            openingMyDatasets: false,
            // On a customer's site: the signed-in user is the customer
            siteOwner: false,
            // The menu of a visitor who is not signed in (theme, legal pages) is open
            visitorMenuOpen: false,
            usersManagement: false,
            accountManagement: false,
            shareFile: null,
            updateNotesOpen: false,
            preferencesOpen: false,
            // The tab the window opens on (undefined: its first)
            preferencesTab: undefined
        }
    },

    computed: {
        // Settings belong to the dataset page; a viewer (a file's, a saved view, a report) has none. Worked out from the
        // route as it is now, so a viewer reached by navigation has none either (the page's own settings request
        // is not there to answer it)
        showSettings: function () {
            return !!this.params.ds && !this.params.encodedPath && !this.$route.meta?.viewer;
        },
        // The popup menu is rendered in <body>: styled through pass-through, not global CSS
        userMenuPt: function () {
            return {
                // Before the menu's own keys (capture): the arrow keys, Enter and Space on the Theme row change the theme
                root: { onKeydownCapture: this.onUserMenuKey },
                // An item's ariaLabel replaces the label as its accessible name
                item: ({ context }) => (context.item?.ariaLabel ? { 'aria-label': context.item.ariaLabel } : {}),
                itemIcon: { style: { width: '1.25rem', display: 'inline-flex', justifyContent: 'center' } },
                itemLabel: ({ context }) => {
                    const cls = context.item?.class ?? '';
                    if (cls === 'user-menu-header') return { style: { fontWeight: 'bold' } };
                    // A storage row from 90 % of the quota is amber, from 100 % red
                    if (cls.includes('user-menu-storage-over')) return { style: { color: 'var(--ddb-danger)', fontWeight: 'bold' } };
                    if (cls.includes('user-menu-storage-warn')) return { style: { color: 'var(--ddb-warning)', fontWeight: 'bold' } };
                    return {};
                }
            };
        },
        ...mapState(useAuthStore, { username: 'username', loggedIn: 'isLoggedIn', isAdmin: 'isAdmin', featuresVersion: 'featuresVersion', account: 'account' }),
        // An account without a plan (libs/ddb/accountService.js): no storage of its own
        guest: function () {
            return !!this.account?.guest;
        },
        // On a customer's site, the pages about an account are the customer's only
        branding: function () {
            return this.ownAccountHere && maySeeBranding(!!useAuthStore().feature(Features.BRANDING), this.account);
        },
        ownAccountHere: function () {
            return !currentSite() || this.siteOwner;
        },
        sites: function () {
            return !!(this.featuresVersion, reg.features?.value(Features.SITE_DOMAIN));
        },
        // The customer's brand on the page, null for the installation's (stores/brand.js)
        ...mapState(useBrandStore, { brand: 'brand', brandPending: 'pending', brandUnnamed: 'unnamed', headerBrand: 'header' }),
        people: function () {
            return this.ownAccountHere && maySeePeople(!!useAuthStore().feature(Features.INVITATIONS), this.account);
        },
        hasLegalLinks: function () {
            return legalLinks().length > 0;
        },
        // `unavailable`: the dataset did not load (ResourceState), so it has no Download, Share or Settings
        ...mapState(useDatasetSessionStore, ['selectedFiles', 'activeTab', 'activeBulkDownload', 'unavailable', 'rootEntry', 'sharedLink']),
        // Download, Share/Embed and Settings as the registry resolves them for the dataset and the
        // selection (the 'header' surface: shown where they apply, Download disabled with its reason)
        datasetActions: function () {
            const ctx = {
                getSelectedEntries: () => this.selectedFiles,
                permissions: permissionsOf(this.rootEntry),
                signedIn: this.loggedIn,
                unavailable: this.unavailable,
                downloadInProgress: () => this.isDownloading || this.activeBulkDownload,
                emit: (event, ...args) => {
                    // A single file downloads at once; an archive asks first
                    if (event === 'downloadItems') {
                        if (needsConfirm(this.selectedFiles)) this.askDownload();
                        else this.startDownload();
                    }
                    else if (event === 'shareEmbed') this.shareFile = args[0];
                    else if (event === 'settings') useDatasetSessionStore().requestSettings();
                }
            };
            return Object.fromEntries(HEADER_ACTIONS.map(id => [id, resolveAction(id, ctx, 'header')]));
        },
        // The state of the storage quota, from the one helper (libs/storageUsage.js); null until it is read
        storageNow: function () {
            return this.storageInfo ? storageUsage(this.storageInfo.used, this.storageInfo.total) : null;
        },
        homeTarget: function () {
            return homeLocation();
        },
        onLoginRoute: function () {
            return this.$route.name === 'Login' || this.$route.name === 'LoginHome';
        },

        downloadUrl: function () {
            const { org, ds } = this.params;
            if (org && ds) {
                const dataset = reg.Organization(org).Dataset(ds);

                if (this.selectedFiles.length > 0) {
                    return dataset.downloadUrl(this.selectedFiles.map(f => {
                        const { path } = utils.parseUri(f.path);
                        return path;
                    }));
                } else {
                    return dataset.downloadUrl();
                }
            }
            return null;
        },

        fileUploads: function () {
            return !HubOptions.disableDatasetCreation;
        },

        // The banner for the light and the dark scheme, or null: the icon and the name instead
        logos: function () {
            return this.headerBrand.logos;
        },
        // A customer's logo has its name written beside it
        logoAlt: function () {
            return this.brand ? '' : this.appName || 'Home';
        },
        appIcon: function () {
            return (HubOptions.appIcon === "dronedb" || HubOptions.appIcon === undefined) ?
                "icon-dronedb" :
                `icon ${HubOptions.appIcon}`;
        },
        appIconUrl: function () {
            if (this.brand) return this.brand.iconUrl ?? null;
            // When AppIcon is a URL or absolute/relative path (starts with
            // "/", "http://", "https://" or "data:"), render it as an <img>
            // instead of treating it as a CSS icon class.
            const v = HubOptions.appIcon;
            if (typeof v !== "string") return null;
            if (/^(https?:|data:|\/)/.test(v)) return v;
            return null;
        },
        appName: function () {
            // No hardcoded fallback: when AppName is not configured the
            // logo banner alone is shown (the banner already carries the
            // wordmark).
            return this.headerBrand.name;
        },
        updateTitle: function () {
            const { latestVersion, currentVersion } = this.updateInfo;
            return `Registry ${latestVersion} is available (current: ${currentVersion}) - what's new`;
        },
        updateLabel: function () {
            return `Registry ${this.updateInfo.latestVersion} is available, show what's new`;
        },
        // The size and the count of the question: the selection's, or the dataset's root entry's
        downloadConfirmMessage: function () {
            const root = this.rootEntry;
            return confirmMessage(describeSelection(this.selectedFiles), { count: root?.properties?.entries, size: root?.size },
                { size: this.downloadSize, failed: this.downloadSizeFailed });
        },
        // Download/Share toolbar actions are only meaningful on the file-listing
        // tabs (Files explorer, or the mobile FileBrowser). They are hidden on
        // Map/Tasks/Properties to avoid acting on a stale selection.
        onFilesTab: function () {
            return this.activeTab === 'explorer' || this.activeTab === 'filebrowser';
        },
        // The user menu in labelled groups (libs/userMenuItems.js); the header only says what each entry does
        userMenuItems: function () {
            return userMenuItems({
                loggedIn: this.loggedIn,
                username: this.username,
                isAdmin: this.isAdmin,
                accountManagement: this.accountManagement,
                usersManagement: this.usersManagement,
                fileUploads: this.fileUploads,
                people: this.people,
                branding: this.branding,
                sites: this.sites,
                guest: this.guest,
                storage: this.storageInfo,
                versions: this.versions,
                appearance: this.appearance,
                run: {
                    myDatasets: () => this.myDatasets(),
                    upload: () => this.$router.push({ name: 'Upload' }),
                    people: () => this.$router.push({ name: 'People' }),
                    branding: () => this.$router.push({ name: 'Branding' }),
                    storage: () => { this.storageInfoDialogOpen = true; },
                    account: () => this.manageAccount(),
                    preferences: () => this.openPreferences(),
                    users: () => this.manageUsers(),
                    jobs: () => this.adminJobs(),
                    sites: () => this.$router.push({ name: 'AdminSites' }),
                    config: () => this.adminConfig(),
                    logout: () => this.logout()
                }
            });
        },
        // The theme button of a visitor who is not signed in: the icon and the name of the choice in force
        themeChoice: function () {
            return APPEARANCES.find(option => option.value === this.appearance) ?? APPEARANCES[0];
        },
        themeIcon: function () {
            return this.themeChoice.icon;
        },
        themeName: function () {
            return `Theme: ${this.themeChoice.label}`;
        },
        visitorMenuName: function () {
            return this.hasLegalLinks ? `${this.themeName}, privacy and terms` : this.themeName;
        },
        // Organizations, as a link of the header (Upload is in the user menu); not on the page it leads to
        primaryNav: function () {
            return primaryNavItems({ loggedIn: this.loggedIn, home: this.homeTarget, current: this.$route });
        }
    },
    watch: {
        loggedIn: function (loggedIn) {
            this.readSiteOwner();
            if (loggedIn) {
                this.refreshStorageInfo();
                this.openPreferencesFromLink();
            } else {
                this.storageInfo = null;
                this.updateNotesOpen = false;
                this.preferencesOpen = false;
                this.usersManagement = false;
                this.accountManagement = false;
            }
        },
        featuresVersion: function () {
            this.checkUserManagement();
        },
        // An admin signs in, or the feature flags arrive: ask for the update info (once per session)
        updateCheckActive: {
            immediate: true,
            handler: function (active) {
                if (active) this.loadUpdateInfo();
            }
        },
        $route: function (to) {
            const { params } = to;

            this.showDownload = !!params.ds;
            this.showShare = !!params.ds;

            // Off the dataset page there is no selection, tab or archive in progress
            if (!params.ds) useDatasetSessionStore().reset();

            this.params = params;
            this.openPreferencesFromLink();
        }
    },
    mounted: function () {

        this._onAddItems = () => {
            this.refreshStorageInfo();
        };
        this._onDeleteEntries = () => {
            this.refreshStorageInfo();
        };
        emitter.on('addItems', this._onAddItems);
        emitter.on('deleteEntries', this._onDeleteEntries);


        this.refreshStorageInfo();
        this.checkUserManagement();
        this.openPreferencesFromLink();
        this.readSiteOwner();
    },
    beforeUnmount: function () {

        emitter.off('addItems', this._onAddItems);
        emitter.off('deleteEntries', this._onDeleteEntries);
        this.stopDownloadSizeReading();
    },
    methods: {
        handleStorageInfoDialogClose: function () {
            this.storageInfoDialogOpen = false;
        },

        readSiteOwner: async function () {
            this.siteOwner = !!currentSite() && this.loggedIn && await ownsSite();
        },

        refreshStorageInfo: async function () {
            if (!HubOptions.disableStorageInfo) {
                try {
                    this.storageInfo = await reg.storageInfo();
                } catch (e) {
                    console.log(e.message);
                }
            }
        },
        // The session may have gone since the menu was drawn (cleared storage, a sign-out
        // elsewhere): then the header catches up and the user signs in again, coming back here.
        // No notice: nothing says the session expired
        myDatasets: async function () {
            if (!this.username || !reg.isLoggedIn()) {
                useAuthStore().sync();
                this.$router.push(loginLocation(currentPath())).catch(() => { });
                return;
            }
            // A one-organization install: its datasets are home
            const home = homeLocation();
            // A guest owns no organization that is open, and a customer's site has its own list: the list
            if (home.name === 'Datasets' || this.guest || currentSite()) {
                this.$router.push(home);
                return;
            }
            // A second click while the organizations are read does nothing
            if (this.openingMyDatasets) return;
            this.openingMyDatasets = true;
            const userName = this.username;
            const from = this.$route.fullPath;
            const org = await myOrganizationSlug(userName);
            this.openingMyDatasets = false;
            // Gone elsewhere, or signed out, meanwhile: the user is not pulled away
            if (this.$route.fullPath !== from || this.username !== userName) return;
            this.$router.push({ name: 'Datasets', params: { org } });
        },
        manageUsers: function () {
            this.$router.push({ name: "Users" });
        },
        adminJobs: function () {
            this.$router.push({ name: "AdminJobs" });
        },
        adminConfig: function () {
            this.$router.push({ name: "AdminConfig" });
        },
        manageAccount: function () {
            this.$router.push({ name: "Account" });
        },
        /** @param {string} [tab] the tab to show first */
        openPreferences: function (tab) {
            this.preferencesTab = tab;
            this.preferencesOpen = true;
        },

        // A link with ?preferences=<tab> (e.g. the opt-out link of an e-mail) opens the window on
        // that tab, then leaves the URL as it would be without it, so a reload or a shared URL does
        // not open it again. The router guard signs an anonymous user in first, keeping the link.
        // The query and the hash come from the address bar, not $route: a map writes its layers
        // and its Plant Health hash without a navigation, and $route would put the old ones back.
        openPreferencesFromLink: function () {
            const { query, hash } = currentLocation();
            const { path } = this.$route;
            if (!this.loggedIn || !Object.hasOwn(query, PREFERENCES_QUERY)) return;
            const { [PREFERENCES_QUERY]: tab, ...rest } = query;
            this.openPreferences(typeof tab === 'string' && tab ? tab : undefined);
            this.$router.replace({ path, query: rest, hash }).catch(() => { });
        },
        // Asks before an archive download. A folder's size is read from the server meanwhile
        // ("Calculating size…"), as the delete question does; the user can answer before it arrives.
        askDownload: function () {
            this.stopDownloadSizeReading();
            this.downloadSize = null;
            this.downloadSizeFailed = false;
            if (describeSelection(this.selectedFiles).hasFolder) {
                const { org, ds } = this.params;
                const reading = new AbortController();
                this.stopSizeReading = () => reading.abort();
                selectionSize(reg.Organization(org).Dataset(ds), this.selectedFiles, { signal: reading.signal })
                    .then(total => { if (!reading.signal.aborted) this.downloadSize = total; })
                    .catch(e => {
                        if (reading.signal.aborted) return;
                        this.downloadSizeFailed = true;
                        console.warn('Cannot read the size of the selection:', e);
                    });
            }
            this.downloadConfirmOpen = true;
        },
        stopDownloadSizeReading: function () {
            if (this.stopSizeReading) this.stopSizeReading();
            this.stopSizeReading = null;
        },
        handleDownloadConfirmClose: function (action) {
            this.downloadConfirmOpen = false;
            this.stopDownloadSizeReading();
            if (action === 'confirm') return this.startDownload();
        },

        startDownload: async function () {
            if (this.isDownloading) return;
            if (this.activeBulkDownload) return;

            const { org, ds } = this.params;
            const dataset = reg.Organization(org).Dataset(ds);

            const paths = this.selectedFiles.length > 0
                ? this.selectedFiles.map(f => {
                    const { path } = utils.parseUri(f.path);
                    return path;
                })
                : undefined;

            this.isDownloading = true;
            try {
                await downloadFromDataset({
                    dataset, paths, files: this.selectedFiles,
                    signedIn: this.loggedIn,
                    thresholdBytes: reg.features.value(Features.BULK_DOWNLOAD_ASYNC_THRESHOLD_BYTES),
                    runTask: this.runHeavyTask
                });
            } catch (err) {
                notifyDownloadError(err);
            } finally {
                this.isDownloading = false;
            }
        },

        handleCloseShareEmbed: function () {
            this.shareFile = null;
        },

        // To Login first: a page with unsaved edits asks, and Cancel keeps the page and the
        // session. The session ends once nothing stops the navigation, before Login shows (Login
        // sends a signed-in user back to where they came from). It ends for the website's single
        // sign-on too, at the same moment: Login signs in with the cookie of the website otherwise.
        logout: async function () {
            let signedOut = false;
            let websiteSignOut = Promise.resolve();
            const endSession = () => {
                if (signedOut) return;
                signedOut = true;
                try {
                    useAuthStore().logout();
                } catch (e) {
                    console.warn('Logout error:', e.message);
                }
                websiteSignOut = xAuthSignOut();
            };
            const removeHook = this.$router.beforeResolve(to => {
                if (to.name !== 'Login') return;
                removeHook();
                endSession();
            });
            let failure;
            try {
                failure = await this.$router.push(loginLocation(currentPath()));
            } catch (e) {
                failure = e;
            } finally {
                removeHook();
            }
            // Already on that address (nothing to leave), or Login could not be reached (its code
            // did not load): sign out all the same. Only a guard's Cancel keeps the session.
            if (isNavigationFailure(failure, NavigationFailureType.duplicated) || (failure instanceof Error && !isNavigationFailure(failure))) {
                if (!signedOut) console.warn('Logout error:', failure.message);
                endSession();
            }
            if (!signedOut) return;
            try {
                await websiteSignOut;
            } catch (e) {
                console.warn('Logout error:', e.message);
            }
        },

        login: function () {
            // On Login already: keep the page it returns to. Elsewhere: back to the address as it
            // is now, with what a map wrote without a navigation
            const redirect = this.onLoginRoute ? this.$route.query?.redirect : currentPath();
            this.$router.push(loginLocation(typeof redirect === 'string' ? redirect : undefined)).catch(() => { });
        },

        toggleUserMenu: function (event) {
            this.$refs.userMenu.toggle(event);
        },
        /** @param {Event} event */
        toggleVisitorMenu: function (event) {
            /** @type {import('primevue/popover').default} */ (this.$refs.visitorMenu).toggle(event);
        },

        // A key on the open user menu, before the menu reads it. On the Theme row (the item the list points to)
        // Left and Right move the theme along System, Light, Dark, and Enter and Space to the next one; the menu
        // stays open. Any other key, and any key on another row, is the menu's.
        onUserMenuKey: function (event) {
            const step = THEME_KEYS[event.code];
            if (!step) return;
            const id = event.target?.getAttribute?.('aria-activedescendant');
            const row = id ? document.getElementById(id) : null;
            if (!row?.classList.contains('user-menu-theme')) return;
            event.preventDefault();
            event.stopPropagation();
            this.appearance = stepAppearance(this.appearance, step);
        },

        // The menu closed. When it closed while its list had the focus (Tab, or Escape) the list is gone with
        // the menu, and the focus would be lost: it goes back to the button, from where Tab moves on
        onMenuHide: function () {
            this.menuOpen = false;
            const container = this.$refs.userMenu?.container;
            const button = this.$el?.querySelector?.('.user-menu-button');
            if (container && button && container.contains(document.activeElement)) button.focus();
        },

        bytes: function (value) {
            return bytesToSize(value);
        },
        checkUserManagement() {
            const isLocalAuth = reg.features.get(Features.USER_MANAGEMENT);
            this.usersManagement = isLocalAuth;
            this.accountManagement = isLocalAuth && !HubOptions.disableAccountManagement;
        }
    }
}
</script>

<style scoped>
#header {
    margin: 0;
    padding: var(--ddb-spacing-md);
    width: 100%;
    box-shadow: var(--ddb-shadow-sm);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    z-index: 2;
    gap: var(--ddb-spacing-xs);

    .logo {
        display: flex;
        align-items: center;
        /* A tap target of 2rem, whatever the height of the logo */
        min-height: 2rem;
        text-decoration: none;

        &>img {
            height: 2rem;
        }

        .app-icon {
            font-size: var(--ddb-font-size-lg);
        }

        .app-icon-img {
            height: 2rem;
            margin-right: 0.5rem;
        }

        .app-name {
            font-size: 2rem;
            color: var(--ddb-text);
            font-weight: bold;
            display: inline-block;
        }

        .icon-dronedb {
            margin-right: 1.25rem;
        }
    }

    /* Unseen, not absent, while a visitor's dataset has not said whose it is: the page keeps its layout, and no header
       of the wrong brand shows first */
    &.brand-pending {
        visibility: hidden;
    }

    /* A customer's brand: a long name is cut, and never pushes the buttons out */
    .logo.brand-logo {
        min-width: 0;
        max-width: 100%;
        gap: var(--ddb-spacing-sm);

        &>img {
            object-fit: contain;
            max-width: 12rem;
        }

        .app-name,
        .brand-name {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: var(--ddb-font-size-md);
            font-weight: bold;
            color: var(--ddb-text);
        }
    }

    .powered-by {
        font-size: var(--ddb-font-size-sm);
        color: var(--ddb-text-muted);
        text-decoration: none;
        white-space: nowrap;
        padding: var(--ddb-spacing-xs);
    }

    @media screen and (max-width: 575.98px) {
        .logo.brand-logo {
            max-width: calc(100vw - 2 * var(--ddb-spacing-md));

            &>img {
                max-width: 8rem;
            }
        }
    }

    @media screen and (max-width: 767.98px) {
        .logo > img {
            height: 1.5rem;
            max-width: 8rem;
        }
    }

    .right {
        margin-left: auto;
        display: flex;
        align-items: center;
        gap: var(--ddb-spacing-xs);
    }

    /* Organizations and Upload: icons on a phone, with their names from sm */
    .primary-nav {
        display: flex;
        align-items: center;
        gap: var(--ddb-spacing-xs);
        margin-left: var(--ddb-spacing-sm);
    }

    .primary-nav-link {
        display: inline-flex;
        align-items: center;
        gap: var(--ddb-spacing-xs);
        min-height: 2rem;
        padding: 0 var(--ddb-spacing-sm);
        border-radius: var(--ddb-radius-md);
        color: var(--ddb-text-secondary);
        text-decoration: none;
        /* One text size in the header: the breadcrumb and the small buttons have it too */
        font-size: var(--ddb-font-size-ui);
    }

    .primary-nav-link:hover {
        color: var(--ddb-text);
        background: var(--ddb-bg-hover);
    }

    .primary-nav-link[aria-current="page"] {
        color: var(--ddb-text);
        font-weight: 600;
        background: var(--ddb-bg-hover);
    }

    .primary-nav-label {
        display: none;
    }

    @media screen and (min-width: 576px) {
        .primary-nav-label {
            display: inline;
        }
    }

    /* Between the logo and the buttons from lg; on a row of its own below (the tablet layout of
       libs/responsiveColumns.js, TABLET_MEDIA_QUERY), where the logo, the main navigation and the buttons leave a name
       too little room. On a row with them the breadcrumb takes 12rem at least (the visibility, about 6rem, and the start
       of the name): a header that cannot give it that much puts it on the next row (#header wraps), and it never goes
       under its own smallest width (HubBreadcrumb: the visibility), so it never lies over the buttons */
    .header-crumbs {
        flex: 1 1 12rem;
        margin-left: var(--ddb-spacing-md);
    }

    @media screen and (max-width: 991.98px) {
        .header-crumbs {
            order: 3;
            flex: 1 0 100%;
            margin-left: 0;
        }
    }

    .user-name,
    .header-action-label {
        margin-left: var(--ddb-spacing-xs);
    }

    .user-role {
        margin-left: var(--ddb-spacing-xs);
        padding: 0 var(--ddb-spacing-xs);
        border-radius: var(--ddb-radius-md);
        background: var(--ddb-bg-hover);
        font-size: var(--ddb-font-size-sm);
    }
}

.storage-info-content {
    text-align: center;

    .storage-progress-bar {
        width: var(--ddb-sidebar-width);
        height: var(--ddb-spacing-lg);
        margin: var(--ddb-spacing-lg) auto var(--ddb-spacing-sm) auto;
    }

    .storage-percentage {
        font-size: var(--ddb-font-size-lg);
        font-weight: bold;
        margin-bottom: var(--ddb-spacing-xs);
    }
}

/* The Theme row of the user menu, rendered in <body> (outside #header) from this template: the switch at the end */
.user-menu-theme-row {
    gap: var(--ddb-spacing-sm);
}

.user-menu-theme-switch {
    margin-inline-start: auto;
}

.visitor-menu {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
    align-items: center;
}
</style>
