<template>
    <div ref="shellEl" class="viewer-shell" :class="{ dark, 'has-overlay-title': titleOverView }">
        <div v-if="!embed && titlePlace === 'bar'" class="viewer-bar">
            <RouterLink v-if="backLocation" :to="backLocation" class="viewer-back"
                        :title="backLabel" :aria-label="backLabel">
                <i class="fa-solid fa-arrow-left" />
            </RouterLink>
            <slot name="bar">
                <span class="viewer-name" :title="shownName">{{ shownName }}</span>
            </slot>
        </div>

        <!-- In place of the bar: the title and the viewer's tools over the view. It stays where it is from the first moment,
             over the loading, the errors, the page states and the build state -->
        <div v-if="titlePlace === 'overlay'" class="viewer-overlay-row" :class="{ 'in-flow': rowInFlow }">
            <ViewerTitle v-if="!embed" :back-to="backLocation" :back-label="backLabel" :name="shownName" />
            <slot name="tools" />
        </div>

        <!-- The file or its dataset did not load: not found, no access, sign in, a link that cannot be read, a busy dataset -->
        <ResourceState v-if="loadKind" :kind="loadKind" :resource="stateResource" :name="stateName" :message="stateMessage"
                       :busy="datasetBusy.busy.value" :actions="datasetBusy.actions.value" :back-to="backLocation" :back-label="backLabel" />
        <template v-else>
            <!-- A viewer that cannot open is an error, not a warning -->
            <Message v-model="error" severity="error" no-dismiss />
            <!-- Any other failure to load: the message above, and the way back -->
            <div v-if="loadError && returnLocation" class="viewer-failed">
                <!-- Embedded: the dataset opens in a new tab, not in the frame (ResourceState does the same) -->
                <RouterLink :to="returnLocation" :target="embed ? '_blank' : undefined" :rel="embed ? 'noopener' : undefined">
                    <i class="fa-solid fa-arrow-left" /> Back to the dataset
                </RouterLink>
            </div>
            <div v-if="loading" class="viewer-loading">
                <slot name="loading">
                    <LoadingSpinner :label="loadingText" />
                </slot>
            </div>

            <div class="container-wrapper">
                <slot />
                <!-- The file cannot open yet: its build is missing, running, on hold or failed -->
                <div v-if="build" class="viewer-build" role="status" aria-live="polite" :data-status="build.status">
                    <i class="fa-solid viewer-build-icon" :class="buildIcon" aria-hidden="true" />
                    <div class="viewer-build-title">{{ build.title }}</div>
                    <p class="viewer-build-text">{{ build.text }}</p>
                    <p v-if="build.error" class="viewer-build-error" role="alert">{{ build.error }}</p>
                    <Button v-if="build.canBuild" :label="build.actionLabel" icon="fa-solid fa-hammer" severity="primary" size="small"
                            @click="emit('build')" />
                    <!-- Another viewer that shows the file, when this one cannot -->
                    <Button v-if="build.link" as="router-link" :to="build.link.to" :label="build.link.label" :icon="build.link.icon"
                            severity="secondary" size="small" class="viewer-build-link" />
                </div>
                <button v-if="settingsButton && ready" class="btn-settings" :class="settingsButton" :title="settingsTitle"
                        :aria-label="settingsTitle" :aria-expanded="settingsOpen" :aria-controls="panelId" @click="settingsOpen = !settingsOpen">
                    <i class="fa-solid fa-gear" />
                </button>

                <!-- Navigation toolbar (opt-in): Home, fullscreen, what the viewer adds in `nav`, and the help -->
                <div v-if="navToolbar && ready" class="viewer-nav" :class="navSide" role="toolbar" aria-label="View controls">
                    <button type="button" class="viewer-nav-button" title="Home: back to the framed view (Home, H or 0)"
                            aria-label="Home" @click="goHome">
                        <i class="fa-solid fa-house" />
                    </button>
                    <button v-if="canFullscreen" type="button" class="viewer-nav-button"
                            :title="fullscreenTitle" :aria-label="fullscreenLabel"
                            :aria-pressed="isFullscreen" @click="toggleFullscreen">
                        <i :class="fullscreenIcon" />
                    </button>
                    <slot name="nav" />
                    <button ref="helpButton" type="button" class="viewer-nav-button" title="Controls" aria-label="Controls"
                            aria-haspopup="dialog" :aria-expanded="helpOpen" :aria-controls="helpId" @click="helpOpen = !helpOpen">
                        <i class="fa-solid fa-question" />
                    </button>
                    <div v-if="helpOpen" :id="helpId" ref="helpEl" class="viewer-help" role="dialog" aria-modal="false"
                         aria-label="Controls" tabindex="-1">
                        <div class="viewer-help-title">Controls</div>
                        <dl class="viewer-help-list">
                            <template v-for="gesture in helpRows" :key="gesture.input">
                                <dt>{{ gesture.input }}</dt>
                                <dd>{{ gesture.action }}</dd>
                            </template>
                        </dl>
                    </div>
                </div>

                <!-- The settings, docked on the side of their button: not modal, and it leaves the centre of the view clear -->
                <aside v-if="settingsOpen" :id="panelId" ref="panelEl" class="viewer-settings-panel" :class="panelPlace" role="dialog"
                       aria-modal="false" :aria-label="settingsTitle" tabindex="-1">
                    <div class="viewer-panel-head">
                        <span class="viewer-panel-title">{{ settingsTitle }}</span>
                        <button type="button" class="viewer-panel-close" title="Close" aria-label="Close" @click="settingsOpen = false">
                            <i class="fa-solid fa-xmark" />
                        </button>
                    </div>
                    <div class="viewer-settings">
                        <slot name="settings" />
                    </div>
                </aside>
            </div>
        </template>
        <!-- The question of the Cancel of a busy dataset -->
        <DialogHost :dialogs="busyDialogs" />
    </div>
</template>

<script setup>
/**
 * ViewerShell - the frame every file viewer shares: the view bar (the way back to the dataset
 * and the file name, or the viewer's own content in its `bar` slot; none when embedded) or, in its
 * place, the title over the view (below), the error message, the page state of a file that did not
 * load (ResourceState, from `load-error`), the loading indicator, the viewer area, an optional
 * settings button with its panel, and an optional navigation toolbar. A viewer whose file waits for its build passes the state in `build`
 * (useViewerBuild): the shell shows it, with the Build / Rebuild button (the `build` event), over the view.
 *
 * The settings open in a panel docked inside the viewer area, on the side of the settings button
 * (a default side when there is none, as in the splat viewer, which has its own button and sets
 * `settings-open`): not modal, Escape closes it, and it leaves the centre of the view clear.
 *
 * A viewer that shows a scene or an image has no view bar (`title-place="overlay"`): ViewerTitle (the way back and the
 * name; none when embedded) stands over the view at the top left, with what the viewer puts in the `tools` slot beside
 * it, on a phone below it. While the shell shows the loading, an error or a page state, that row is in the flow and they
 * start below it. A viewer sets on its shell `--viewer-row-inset` (the distance from the top and the left) and
 * `--viewer-row-room-right` (what the row leaves free at the right edge); the shell sets `--viewer-title-room`, the
 * height a title takes from the top of the view, for what a viewer stands under it. With `title-place="viewer"` the
 * shell shows no bar and no title: the viewer draws its own ViewerTitle.
 *
 * The navigation toolbar (`nav-toolbar`, once `ready`) has Home (the `home` event, also on the keys
 * Home, H and 0 unless a field has the focus), fullscreen of the shell and a "?" help that lists
 * the `gestures` the viewer passes in. A viewer adds its own buttons in the `nav` slot.
 *
 * Fullscreen of the shell is on the toolbar, and on the F key unless a field has the focus. A viewer
 * that has no navigation toolbar (`own-fullscreen`) has the F key too, and draws the button in a bar of its own from the
 * exposed `fullscreen` ({ icon, label, attrs }: its glyph, its accessible name and what to bind on it; null where the browser cannot). The F key is not taken while a
 * modal dialog has the focus, when a handler before the shell has taken the key, or when the viewer's
 * `fullscreen-key` says the key is its own (it returns false: Potree's fly mode flies down on F).
 *
 *   <ViewerShell id="model" v-model:error="error" v-model:settings-open="showSettings" :loading="loading"
 *                :load-error="loadError" loading-text="Loading model..." :ready="loaded" settings-title="Lighting"
 *                settings-button="bottom-left">
 *       <canvas ref="canvas" />
 *       <template #settings>…</template>
 *   </ViewerShell>
 */
import { computed, inject, ref, watch, useId, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import reg from '@/libs/api/sharedRegistry';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useDatasetBusy } from '@/composables/useDatasetBusy';
import ddb from 'ddb';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import ViewerTitle from '@/components/ViewerTitle.vue';
import Message from '@/components/HubMessage.vue';
import Button from 'primevue/button';
import ResourceState from '@/components/ResourceState.vue';
import { useOverlay } from '@/composables/useOverlay';
import { filePathOfRoute, isRootViewer, returnLocationOf } from '@/libs/dataset/datasetLinks';
import { LoadErrorKind, loadErrorKind, datasetBusyOf } from '@/libs/ddb/apiError';
import keyboard from '@/libs/keyboard';
import { supportsFullScreen } from '@/libs/utils';
import { useFullscreen } from '@/composables/useFullscreen';
import { fullscreenRoot } from '@/libs/views/viewerFullscreen';
import { inModalDialog } from '@/libs/views/modalFocus';
import { isTypingTarget } from '@/libs/typingTarget';

const error = defineModel('error', { type: String, default: '' });
const settingsOpen = defineModel('settingsOpen', { type: Boolean, default: false });
const props = defineProps({
    loading: { type: Boolean, default: false },
    /** The error the file did not load with (useViewerEntry's `loadError`): its page state, or the message and the way back */
    loadError: { type: null, default: null },
    /** The name in the view bar or the title; the file the address names by default */
    name: { type: String, default: null },
    /** Dark viewer background (3D and panorama viewers) */
    dark: { type: Boolean, default: false },
    loadingText: { type: String, default: '' },
    /** The viewer has loaded: show its settings button */
    ready: { type: Boolean, default: false },
    /** Where the settings button goes ('bottom-left', 'bottom-right'); none when empty */
    settingsButton: { type: String, default: '' },
    settingsTitle: { type: String, default: 'Settings' },
    settingsId: { type: String, default: undefined },
    /** Show the navigation toolbar (Home, fullscreen, help) once `ready`, and take the keys Home, H and 0 */
    navToolbar: { type: Boolean, default: false },
    /**
     * Where the way back and the name are: 'bar', a view bar above the view; 'overlay', over the view at the top left
     * with the `tools` slot beside them; 'viewer', nowhere in the shell (the viewer draws them)
     */
    titlePlace: {
        type: String,
        default: 'bar',
        validator: place => ['bar', 'overlay', 'viewer'].includes(String(place))
    },
    /** The viewer has a fullscreen button of its own (the exposed `fullscreen`): take the key F, without a navigation toolbar */
    ownFullscreen: { type: Boolean, default: false },
    /** Asked on the key F: false leaves the key to the viewer (a key of its own mode), anything else toggles fullscreen */
    fullscreenKey: { type: Function, default: null },
    /** The gestures the viewer understands, listed in the help of the toolbar: [{ input: 'Left drag', action: 'Rotate' }] */
    gestures: { type: Array, default: () => [] },
    /**
     * The build state of a file that cannot open yet (useViewerBuild's `notice`: status, title, text, canBuild, actionLabel,
     * error, link): shown over the view with the Build / Rebuild button when `canBuild` and a link to another viewer
     * when `link`; null when the file opens
     */
    build: { type: Object, default: null }
});
const emit = defineEmits(['home', 'build']);

// The side the settings panel takes when the viewer has no settings button of the shell (the splat viewer has its own)
const DEFAULT_PANEL_SIDE = 'right';
const HOME_KEYS = ['Home', 'h', 'H', '0'];
const FULLSCREEN_KEYS = ['f', 'F'];

// Provided by the app: true on a page embedded in another one, which has no view bar and no title
const embed = inject('embed', false);
const route = useRoute();
const uid = useId();

// The dataset and the dataset page this page goes back to (its folder, with the file to select; for a saved view or a
// report the folder it was opened from), from one place: the map's Back button and the page states use the same
const returnLocation = computed(() => returnLocationOf(route));
const datasetRef = computed(() => {
    const { org, ds } = route?.params ?? {};
    return org && ds ? { org: String(org), ds: String(ds) } : null;
});

// The dataset path the address names, or '' (a saved view names none; a cut link cannot be read)
const routePath = computed(() => filePathOfRoute(route));
const shownName = computed(() => props.name ?? (routePath.value ? ddb.pathutils.basename(routePath.value) : ''));

// The icon of the build state, the one the badge of a tile has: the spinner while it runs, the clock while it waits for
// its turn, the gear when nothing builds it, a warning otherwise
const BUILD_ICONS = Object.freeze({ building: 'fa-circle-notch fa-spin', queued: 'fa-clock', notBuilt: 'fa-gear' });
const buildIcon = computed(() => BUILD_ICONS[props.build?.status] ?? 'fa-triangle-exclamation');

const shellEl = ref(null);
const panelEl = ref(null);
const helpEl = ref(null);
const helpButton = ref(null);
const helpOpen = ref(false);
const { isFullscreen, label: fullscreenLabel, icon: fullscreenIcon, toggle: toggleFullScreenOf } = useFullscreen();
const panelId = computed(() => props.settingsId || `${uid}-settings`);
const helpId = `${uid}-help`;

// The settings panel docks on the side of its button, above it; without a button, at the top of the default side
const panelPlace = computed(() => {
    const side = props.settingsButton.endsWith('left') ? 'left' : props.settingsButton.endsWith('right') ? 'right' : DEFAULT_PANEL_SIDE;
    return [`side-${side}`, props.settingsButton ? 'from-bottom' : 'from-top'];
});
// The toolbar stands in the other bottom corner than the settings button
const navSide = computed(() => (props.settingsButton === 'bottom-left' ? 'bottom-right' : 'bottom-left'));
const helpRows = computed(() => [...props.gestures, { input: 'Home, H or 0', action: 'Back to the framed view' }]);
const canFullscreen = supportsFullScreen();
const fullscreenTitle = computed(() => `${fullscreenLabel.value} (F)`);

const titleOverView = computed(() => props.titlePlace === 'overlay' && !embed);
// What the shell shows at the top of the view starts below the title and the tools: their row takes its room meanwhile
const rowInFlow = computed(() => titleOverView.value && (props.loading || !!error.value || !!props.loadError));

// Escape closes the panel and the help, the topmost first (and returns the focus to what opened it)
useOverlay({
    active: settingsOpen,
    container: () => panelEl.value,
    onEscape: e => { e.preventDefault(); settingsOpen.value = false; },
    autoFocus: true
});
useOverlay({
    active: helpOpen,
    container: () => helpEl.value,
    returnTo: () => helpButton.value,
    onEscape: e => { e.preventDefault(); helpOpen.value = false; }
});

function goHome() {
    emit('home');
}

function toggleFullscreen() {
    // The page, not the shell: the dialogs, toasts and lists of PrimeVue are outside the shell, and would not be drawn (viewerFullscreen)
    toggleFullScreenOf(fullscreenRoot());
}

// The button of a viewer's own bar: the name, the state and the glyph of the toolbar's button
const fullscreen = computed(() => (props.ownFullscreen && canFullscreen ? {
    icon: fullscreenIcon.value,
    label: fullscreenLabel.value,
    attrs: { title: fullscreenTitle.value, 'aria-pressed': isFullscreen.value, onClick: toggleFullscreen }
} : null));
defineExpose({ fullscreen });

/** Typing in a field: the keys belong to it (a slider's Home goes to its start) */
function isTyping(target) {
    return isTypingTarget(target) || (target instanceof Element && !!target.closest('[role="combobox"]'));
}

/** The viewer leaves the key F to the shell: it has no `fullscreen-key`, or that does not return false */
function fullscreenKeyFree(e) {
    return !props.fullscreenKey || props.fullscreenKey(e) !== false;
}

// Home, H and 0 reset the view and F toggles fullscreen, whatever has the focus but a field
function onNavKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    if (props.navToolbar && props.ready && HOME_KEYS.includes(e.key)) {
        e.preventDefault();
        goHome();
    } else if (canFullscreen && FULLSCREEN_KEYS.includes(e.key) && ((props.navToolbar && props.ready) || props.ownFullscreen)
        && !e.defaultPrevented && !inModalDialog(e.target) && fullscreenKeyFree(e)) {
        e.preventDefault();
        // A held key repeats: one toggle per press
        if (!e.repeat) toggleFullscreen();
    }
}

// A click away from the help closes it
function onPointerDown(e) {
    if (!(e.target instanceof Node)) return;
    if (helpEl.value?.contains(e.target) || helpButton.value?.contains(e.target)) return;
    helpOpen.value = false;
}
watch(helpOpen, open => {
    if (open) document.addEventListener('pointerdown', onPointerDown, true);
    else document.removeEventListener('pointerdown', onPointerDown, true);
});

onMounted(() => {
    keyboard.onKeyDown(onNavKey);
});
onBeforeUnmount(() => {
    keyboard.offKeyDown(onNavKey);
    document.removeEventListener('pointerdown', onPointerDown, true);
});

const loadKind = computed(() => loadErrorKind(props.loadError));
// A missing thing is the file (or its dataset), the dataset for a viewer of its root; access is the dataset's
const fileMissing = computed(() => loadKind.value === LoadErrorKind.NOT_FOUND && !isRootViewer(route));
const stateResource = computed(() => (fileMissing.value ? 'file' : 'dataset'));
const stateName = computed(() => (fileMissing.value
    ? routePath.value || shownName.value
    : String(route?.params?.ds ?? '')));
// Its dataset is busy (an import or a rescan runs): the same state as the dataset page's, with the progress and the
// Cancel. The dataset page would only say it is busy: the way back is the list. When the task ends the dataset opens
// (the viewer reads its file again from there), or, for an import that did not succeed, the list
const router = useRouter();
const busyDialogs = useDialogs();
const datasetsList = computed(() => (datasetRef.value ? { name: 'Datasets', params: { org: datasetRef.value.org } } : null));
const datasetApi = computed(() => (datasetRef.value ? reg.Organization(datasetRef.value.org).Dataset(datasetRef.value.ds) : null));
const datasetBusy = useDatasetBusy({
    dataset: () => datasetApi.value,
    dialogs: busyDialogs,
    enterFromStore: () => false,
    onEnded: ({ rolledBack }) => {
        const to = rolledBack ? datasetsList.value : returnLocation.value;
        if (to) void router?.replace(to);
    }
});
watch(() => props.loadError, e => {
    const busy = datasetBusyOf(e);
    if (busy && datasetApi.value) datasetBusy.enter(busy);
}, { immediate: true });
const backLocation = computed(() => (loadKind.value === LoadErrorKind.BUSY ? datasetsList.value : returnLocation.value));
const backLabel = computed(() => (loadKind.value === LoadErrorKind.BUSY ? 'Back to datasets' : 'Back to the dataset'));
const stateMessage = computed(() => (loadKind.value === LoadErrorKind.INVALID_LINK
    ? 'The file path in the address cannot be read. Check that the link was copied whole.'
    : ''));
</script>

<style scoped lang="scss">
@use '../../css/overlay-button' as *;

.viewer-shell {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

.viewer-shell.dark {
    background: var(--ddb-viewer-bg);
}

/* In full screen the page is the fullscreen element (libs/views/viewerFullscreen.js): the shell fills it, over the Hub
   header and under the overlays of PrimeVue (z-index 1000 and more), which are in the page too */
html:fullscreen .viewer-shell {
    position: fixed;
    inset: 0;
    width: auto;
    height: auto;
    z-index: 900;
}

.viewer-bar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    min-width: 0;
    padding: 0.4rem 0.75rem;
    border-bottom: var(--ddb-border-width) solid var(--ddb-border);
    background: var(--ddb-bg);
    color: var(--ddb-text);
}

.viewer-back {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--ddb-radius-sm);
    color: var(--ddb-text);
}

.viewer-back:hover {
    background: var(--ddb-bg-hover);
}

/* The name, or the viewer's own bar content, takes the rest of the line */
.viewer-bar > :deep(:not(.viewer-back)) {
    flex: 1 1 0;
    min-width: 0;
}

.viewer-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

// A title and a gap below it: a button, the padding of the surface on both sides and its border
.viewer-shell.has-overlay-title {
    --viewer-title-room: calc(2.25rem + 2 * 0.25rem + 2 * var(--ddb-border-width) + var(--ddb-spacing-sm));
}

$row-inset: var(--viewer-row-inset, var(--ddb-spacing-md));
$row-room-right: var(--viewer-row-room-right, var(--ddb-spacing-md));

// The title and the tools over the view: a line at the top left that wraps when the tools do not fit beside the title.
// The view under its empty parts stays usable; what stands in it takes the pointer itself
.viewer-overlay-row {
    position: absolute;
    top: $row-inset;
    left: $row-inset;
    right: $row-room-right;
    z-index: 100;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--ddb-spacing-sm);
    pointer-events: none;
}

.viewer-overlay-row > :deep(*) {
    min-width: 0;
}

.viewer-overlay-row.in-flow {
    position: relative;
    inset: auto;
    flex-shrink: 0;
    margin: $row-inset $row-room-right 0 $row-inset;
}

// A phone: the title has the first line, the tools are below it
@media (max-width: 575.98px) {
    .viewer-overlay-row {
        flex-direction: column;
        flex-wrap: nowrap;
    }
}

.viewer-failed {
    padding: 0 var(--ddb-spacing-md) var(--ddb-spacing-md);
}

.dark .viewer-failed a {
    color: var(--ddb-text-on-dark);
}

.viewer-loading {
    margin: 0.5rem;
    text-align: center;
    font-size: var(--ddb-font-size-base);
}

.dark .viewer-loading {
    color: var(--ddb-text-on-dark);
}

.container-wrapper {
    display: flex;
    flex: 1;
    min-height: 0;
    width: 100%;
    position: relative;
}

/* The build state of a file that cannot open yet: centred over the (empty) view */
.viewer-build {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-md);
    text-align: center;
    color: var(--ddb-text);
    background: var(--ddb-bg);
}

.dark .viewer-build {
    color: var(--ddb-text-on-dark);
    background: var(--ddb-viewer-bg);
}

.viewer-build-icon {
    font-size: 2rem;
}

.viewer-build-title {
    font-weight: 600;
    font-size: var(--ddb-font-size-lg, 1.1rem);
}

.viewer-build-text,
.viewer-build-error {
    max-width: 32rem;
    margin: 0;
}

.viewer-build-error {
    font-weight: 600;
}

/* A link that looks like the button next to it */
.viewer-build-link {
    text-decoration: none;
}

.btn-settings {
    position: absolute;
    bottom: var(--ddb-spacing-md);
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 50%;
    background: var(--ddb-overlay-bg);
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    color: var(--ddb-text-on-dark);
    font-size: var(--ddb-font-size-base);
    cursor: pointer;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
}

.btn-settings.bottom-left {
    left: var(--ddb-spacing-md);
}

.btn-settings.bottom-right {
    right: var(--ddb-spacing-md);
}

.btn-settings:hover {
    background: rgba(var(--ddb-shade-rgb), 0.85);
    border-color: rgba(var(--ddb-glass-rgb), 0.5);
}

/* The toolbar of the shell: Home, fullscreen, the viewer's own buttons, help */
.viewer-nav {
    position: absolute;
    bottom: var(--ddb-spacing-md);
    display: flex;
    gap: 0.25rem;
    z-index: 100;
    background: var(--ddb-overlay-bg);
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    border-radius: var(--ddb-border-radius, 4px);
    padding: 0.25rem;
}

.viewer-nav.bottom-left {
    left: var(--ddb-spacing-md);
}

.viewer-nav.bottom-right {
    right: var(--ddb-spacing-md);
}

.viewer-nav-button {
    @include toolbar-button;
}

.viewer-help {
    position: absolute;
    bottom: calc(100% + 0.5rem);
    width: 17rem;
    max-width: calc(100vw - 2 * var(--ddb-spacing-md));
    padding: 0.6rem 0.75rem;
    border-radius: var(--ddb-border-radius, 4px);
    background: var(--ddb-overlay-bg);
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    color: var(--ddb-text-on-dark);
    font-size: 0.8rem;
}

.bottom-left > .viewer-help {
    left: 0;
}

.bottom-right > .viewer-help {
    right: 0;
}

.viewer-help-title {
    margin-bottom: 0.4rem;
    font-weight: 600;
    opacity: 0.85;
}

.viewer-help-list {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.75rem;
    margin: 0;
}

.viewer-help-list dt {
    font-weight: 600;
}

.viewer-help-list dd {
    margin: 0;
}

/* The settings panel: docked at the edge of the view, on the side of its button, up to 18rem wide */
.viewer-settings-panel {
    position: absolute;
    z-index: 110;
    display: flex;
    flex-direction: column;
    width: min(18rem, calc(100% - 2 * var(--ddb-spacing-md)));
    overflow: hidden;
    border: var(--ddb-border-width) solid var(--ddb-border);
    border-radius: var(--ddb-radius-sm);
    background: var(--ddb-bg);
    color: var(--ddb-text);
    box-shadow: var(--ddb-shadow-md);
}

.viewer-settings-panel.side-left {
    left: var(--ddb-spacing-md);
}

.viewer-settings-panel.side-right {
    right: var(--ddb-spacing-md);
}

/* Above the button (2.25rem) that opened it */
.viewer-settings-panel.from-bottom {
    bottom: calc(var(--ddb-spacing-md) + 2.25rem + 0.5rem);
    max-height: calc(100% - 2.25rem - 0.5rem - 2 * var(--ddb-spacing-md));
}

.viewer-settings-panel.from-top {
    top: var(--ddb-spacing-md);
    max-height: calc(100% - 2 * var(--ddb-spacing-md));
}

.viewer-panel-head {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    padding: 0.4rem 0.4rem 0.4rem 0.75rem;
    border-bottom: var(--ddb-border-width) solid var(--ddb-border);
}

.viewer-panel-title {
    font-weight: 600;
}

.viewer-panel-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border: none;
    border-radius: var(--ddb-radius-sm);
    background: transparent;
    color: inherit;
    cursor: pointer;
}

.viewer-panel-close:hover {
    background: var(--ddb-bg-hover);
}

.viewer-settings {
    min-height: 0;
    overflow-y: auto;
    padding: 0.75rem;
}
</style>
