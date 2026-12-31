
// Bootstrap grid system and utilities only (no typography/colors - PrimeVue handles those)
import 'bootstrap/dist/css/bootstrap-grid.min.css';
import 'bootstrap/dist/css/bootstrap-utilities.min.css';

import '../css/app.scss';
import '../css/ol-controls.css';
import '../css/map-labels.css';

// Font Awesome 6 icons
import '@fortawesome/fontawesome-free/css/all.min.css';
// Inter, self-hosted: no third-party request before the login page renders;
// each weight's CSS lists its unicode subsets, the browser fetches the ones it needs
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';

import './libs/keyboard';
import './libs/mouse';

import { createApp } from 'vue';
import PrimeVue from 'primevue/config';
import ToastService from 'primevue/toastservice';
import App from './App.vue';
import { primeVueOptions } from './theme';
import { notify, setToastService } from '@/libs/notify';
import { isUnauthorized } from '@/libs/ddb/apiError';

import { createAppRouter } from './router';
import { handleUnauthorized, markStaleSession } from '@/libs/authRoutes';
import { startImportNotices } from '@/libs/tasks/importNotices';
import taskMonitor from '@/libs/tasks/taskMonitor';
import { mayReadTasks } from '@/libs/tasks/taskAccess';
import { datasetLocation } from '@/libs/dataset/datasetLinks';
import { createPinia } from 'pinia';
import { useAuthStore } from '@/stores/auth';
import { startAppStores } from '@/stores/appStores';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { startLinkWatch } from '@/libs/shareLinks/linkWatch';

import reg from '@/libs/api/sharedRegistry';
import { bootSession } from '@/libs/appBoot';
import { queryParams, inIframe } from '@/libs/utils';
import { startColorScheme } from '@/libs/colorScheme';
import { releasePrimeVueStyleHandlers } from '@/libs/primeVueStyles';

/* global __APP_PRODUCTION__ */
const isProduction = typeof __APP_PRODUCTION__ !== 'undefined' ? __APP_PRODUCTION__ : true;

// lifetime: app (bootstrap)
window.addEventListener('load', function () {

    const params = queryParams(window.location);

    // Hide header if ?embed=1 is in URL
    const embed = !!params.embed || inIframe();

    // The scheme the inline script of index.html applied, kept in step with the Appearance
    // preference and the system from now on (an embedded view follows the system). For the page's life
    startColorScheme({ embedded: embed });

    // The features, the update check and the session (libs/appBoot.js says why in that order), then the app
    async function boot() {
        const { reloading, features, updateNotice, hadSession, sessionEnded } = await bootSession(reg, { embed, isProduction });
        // A reload is in progress: stop the bootstrap to avoid mounting the SPA against a soon-to-be-replaced document
        if (reloading) return;

        // The session ended: a private page goes to Login with the notice, any other page shows
        // it (an embedded view has no sign-in to offer). Before the router is made: it reads the
        // address then.
        markStaleSession({ hadSession, isLoggedIn: reg.isLoggedIn(), embed, ended: sessionEnded });
        const router = createAppRouter(embed);

        const versions = {
            hubVersion: features?.hubVersion ?? null,
            registryVersion: features?.registryVersion ?? null,
            ddbVersion: features?.ddbVersion ?? null
        };
        const app = createApp(App, { notice: updateNotice, versions });
        // The running versions, for the administrator's menu in the header: read once, not loaded again
        app.provide('versions', versions);

        // Pinia before the router: the route guards read the auth store
        const pinia = createPinia();
        app.use(pinia);
        app.use(router);
        app.use(PrimeVue, primeVueOptions);
        // PrimeVue's style elements must not keep the first component of their kind (a closed viewer) for the page's life
        releasePrimeVueStyleHandlers(document);

        // The server rejected the session or a private page needs one: one place
        // decides - end the session and sign in, then come back here
        reg.onUnauthorized(error => handleUnauthorized(router, useAuthStore(pinia), error));
        // The pages of a dataset opened with a share link follow it (an embedded view has no link session)
        if (!embed) startLinkWatch({ router, registry: reg, session: useDatasetSessionStore(pinia) });
        // A sign-out in another tab: this one says so and offers Sign in
        useAuthStore(pinia).bindRouter(router);
        // An import that runs in the background says when it ends, on any page
        startImportNotices(dataset => router.push(datasetLocation(dataset)));
        // The task lists are read only where the user may read them (the members of the organization): no refused request
        taskMonitor.setAccessCheck(mayReadTasks);
        app.use(ToastService);

        // The one toast host (root template) and the notifier every component uses
        setToastService(app.config.globalProperties.$toast);
        app.config.globalProperties.$notify = notify;

        // Embedded (?embed=1 or inside an iframe): no header, no toolbar relays
        app.provide('embed', embed);

        app.config.errorHandler = function (err, vm, info) {
            // Already handled by reg.onUnauthorized
            if (isUnauthorized(err)) return;

            // Log error with context
            console.error(`Vue error in ${info}:`, err);

            // In development, re-throw for debugging
            if (!isProduction) {
                throw err;
            }
            // In production, don't re-throw to avoid complete white screen
        };

        // The stores that watch their state, made outside any component: the account sync of the preferences, started
        // once the boot token refresh has settled (a refresh that cleared the credentials has left the user logged out,
        // so nothing loads), and the clipboard (stores/appStores.js)
        startAppStores(pinia, { embed, router });

        app.mount("#app");

        document.getElementById("main-loading").style.display = 'none';
    }

    boot();
});
