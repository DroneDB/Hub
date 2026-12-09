<template>
    <!-- Not a tab stop, and its keys are the list's: the list holds the focus and names its active tile (useListNavigation) -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/interactive-supports-focus -- the listbox is the focusable element (aria-activedescendant) -->
    <div ref="tile" class="thumbnail" :class="{ selected: file.selected, active, cut }" :title="titleText"
         role="option" :aria-selected="!!file.selected"
         :style="tileStyle" @click="onClick" @contextmenu="onRightClick" @dblclick="onDblClick">
        <!-- A second cue of the selection besides the tint and the outline -->
        <span v-if="file.selected" class="selected-badge" aria-hidden="true"><i class="fa-solid fa-check" /></span>
        <div class="container" :class="{ bordered: thumbnail !== null }" :style="sizeStyle">
            <!-- Show thumbnail image if we have a thumbnail URL and not loading -->
            <img v-if="thumbnail && !loading && !buildActive"
                 :src="thumbnail" alt="" @load="handleImageLoad"
                 @error="handleImageError">

            <!-- The type icon: the fallback when there is no thumbnail, and dimmed while a build is under way (under the spinner
                 of a build that runs, under the clock of one that waits) -->
            <i v-else-if="shownIcon && !loading" class="icon icon-file" :class="[shownIcon, { 'build-dimmed': buildActive }]" :style="iconStyle" />

            <!-- Build loading spinner (highest priority) -->
            <i v-if="buildLoading" class="fa-solid fa-circle-notch fa-spin loading" />

            <!-- Regular loading spinner (when loading thumbnails) -->
            <i v-else-if="loading" class="fa-solid fa-circle-notch fa-spin loading" />

            <!-- Fallback spinner (when no thumbnail, no icon, and not loading) -->
            <i v-else-if="!thumbnail && !shownIcon" class="fa-solid fa-circle-notch fa-spin loading" />

            <!-- What the spinner stands for, in the words of the build states (the badge and the tooltip use them too) -->
            <span v-if="buildLoading" class="build-caption">{{ buildingWord }}</span>

            <!-- Build Status Badges: only for non-default states (queued/pending/failed/not built) -->
            <div v-if="!buildLoading && !loading && shouldShowBuildBadge" class="build-badge" :class="buildBadgeClass">
                <i class="icon" :class="buildBadgeIcon" />
            </div>
        </div>
        <span class="thumbnail-label">{{ label }}</span>
    </div>
</template>

<script>
import { thumbs } from 'ddb';
import Mouse from '@/libs/mouse';
import Keyboard from '@/libs/keyboard';
import { isBuildableType } from '@/libs/entryTypeCapabilities';
import { describeEntryPendingBuild } from '@/libs/build/pendingBuild';
import { shownBuildStatus, activeBuildState, isBuildStopped, canAskForThumbnail, BUILD_WORDS } from '@/libs/build/entryBuild';
import { useBuildCompletion } from '@/composables/useBuildCompletion';
import { tileTitle } from '@/libs/dataset/tileTitle';
import { shouldRetry, retryDelayMs, stripRetryParam } from '@/libs/build/thumbRetryPolicy';
import { thumbnailRequestSize } from '@/libs/thumbnailQueue';
import { tileCssVars } from './tileGeometry';
import { computed, getCurrentInstance } from 'vue';

export default {
    name: 'EntryThumbnail',
    components: {
    },
    // Provided by the Explorer: load when visible, a few at a time
    inject: { thumbnailLoader: { default: null } },
    props: {
        file: {
            type: Object,
            required: true
        },
        size: {
            type: Number,
            required: false,
            default: 128
        },
        lazyLoad: {
            type: Boolean,
            default: false
        },
        dataset: {
            type: Object,
            default: null
        },
        // The tile the keyboard is on (the list's aria-activedescendant)
        active: {
            type: Boolean,
            default: false
        },
        // The file was cut and waits for a paste: the tile is dimmed
        cut: {
            type: Boolean,
            default: false
        }
    },
    emits: ['clicked', 'open'],
    setup(props) {
        // The wait for the build of the file is the shared one: the build the tile shows is the BuildManager's, and
        // the end of a build comes through onBuildEnd. A file that is not built by libddb waits for nothing
        const instance = getCurrentInstance();
        const buildable = () => isBuildableType(props.file.entry.type);
        const { buildState } = useBuildCompletion(
            () => (buildable() ? props.dataset : null),
            () => [props.file.entry.path],
            end => /** @type {any} */ (instance?.proxy)?.onBuildEnd(end));
        // A build under way, by its job or by the server's word: it runs (the spinner and "Building…") or waits for its
        // turn (the clock badge, "Queued"). Either way the tile shows the type icon, never an image of before
        const phase = computed(() => (buildable() ? activeBuildState(buildState.value, props.file.entry) : null));
        const buildActive = computed(() => phase.value !== null);
        const buildLoading = computed(() => phase.value === 'building');
        return { buildState, buildActive, buildLoading };
    },
    data: function () {
        const label = this.file.label;

        return {
            label,
            thumbnail: null,
            icon: null,
            error: null,
            loading: false,
            // Bounded retry state (see libs/build/thumbRetryPolicy)
            retryNumber: 0,
            loadTimeout: null,
            // Within the scroll viewport (plus margin) as the Explorer's visibility tracker says; every tile is without one
            inView: true,
            // The size changed while the tile was out of view: its thumbnail comes again at the new size when it is back
            stale: false
        }
    },
    computed: {
        // The box of the thumbnail and its fallback icon follow the size (the user changes it: S, M, L)
        iconStyle() {
            return { fontSize: (parseInt(this.size / 3) / 16) + 'rem' };
        },
        sizeStyle() {
            return { width: (this.size / 16) + 'rem', height: (this.size / 16) + 'rem' };
        },
        // The spacing and the name height come from the tile geometry the virtual grid sizes its rows by
        tileStyle() {
            return { ...tileCssVars(), maxWidth: (this.size / 16) + 'rem' };
        },
        // Effective badge status: the job gives failure (a running build shows the spinner), the
        // entry says whether the build exists. "ready" (built) is the default and never produces
        // a badge - only queued/pending/failed/notBuilt do.
        effectiveBuildStatus() {
            return shownBuildStatus(this.buildState, this.file.entry);
        },
        // The type icon shown: the one the tile set, and while the file builds the file's own (dimmed under the spinner)
        shownIcon() {
            return this.icon || (this.buildActive ? this.file.icon : null);
        },
        buildingWord() {
            return BUILD_WORDS.building;
        },
        // The entry can have its thumbnail now (a file that needs no build, or one that is built): reactive on the build
        // fields the listing copies onto the entry when its build ends
        thumbnailReady() {
            return canAskForThumbnail(this.file.entry);
        },
        // Name, type, size and build state in plain words, or the error of the tile
        titleText() {
            if (this.error) return this.error;
            const title = tileTitle(this.file.entry, this.buildState ? { currentState: this.buildState.currentState } : null);
            // A build on hold says what it waits for
            return this.effectiveBuildStatus === 'pending'
                ? `${title}\n${describeEntryPendingBuild(this.file.entry).text}`
                : title;
        },
        shouldShowBuildBadge() {
            return !!this.effectiveBuildStatus;
        },
        buildBadgeClass() {
            switch (this.effectiveBuildStatus) {
                case 'failed':
                    return 'error';
                case 'pending':
                    return 'pending';
                case 'queued':
                    return 'queued';
                case 'notBuilt':
                    return 'not-built';
                default:
                    return '';
            }
        },
        buildBadgeIcon() {
            switch (this.effectiveBuildStatus) {
                case 'failed':
                    return 'fa-solid fa-xmark';
                case 'pending':
                    return 'fa-solid fa-triangle-exclamation';
                case 'queued':
                    return 'fa-solid fa-clock';
                case 'notBuilt':
                    return 'fa-solid fa-gear';
                default:
                    return '';
            }
        }
    },
    watch: {
        // A build queued or running: no thumbnail is on show and none is asked for (a build that starts again takes the
        // image away; no load or error event will come, so its turn goes to the next tile)
        buildActive(active) {
            if (!active) return;
            // A retry still waiting would take a slot of the loader for the whole build
            this.clearRetryTimer();
            this.cancelImageRequest();
            this.loading = false;
            this.error = null;
            this.thumbnail = null;
            this.icon = this.file.icon;
        },
        // The entry says it is built now (its listing was read again when its build ended): the thumbnail is asked for
        // once, now when the tile is in view, else when it comes into view. A tile that shows one already keeps it
        thumbnailReady(ready) {
            if (!ready || this.thumbnail || this.buildActive) return;
            if (this.lazyLoad && this.thumbnailLoader && !this.inView) return;
            this.loadThumbnail(true);
        },
        // Another version of the file under the same name (uploaded again): the tile is the same component (keyed by
        // the path), but the thumbnail shown is of the old content. The new one is asked for at once when the tile is in
        // view, else when it comes into view; the old one stays on show until the new one has loaded
        'file.entry.hash'(hash, before) {
            if (hash === before) return;
            this.clearRetryTimer();
            this.cancelImageRequest();
            this.loading = false;
            this.error = null;
            this.retryNumber = 0;
            if (this.lazyLoad && this.thumbnailLoader && !this.inView) {
                // Not in view: the visibility of the tile asks for it (a tile with nothing shown loads when it shows)
                if (this.thumbnail) this.stale = true;
                return;
            }
            this.loadThumbnail(true);
        },
        // Another tile size: a thumbnail shown comes again at the step of the new size, now
        // when the tile is in view, else when it comes into view. A tile still waiting for its turn needs nothing:
        // its URL is built when the turn comes.
        size(size, before) {
            if (!this.thumbnail || thumbnailRequestSize(size) === thumbnailRequestSize(before)) return;
            if (this.inView) this.refreshSize();
            else this.stale = true;
        }
    },
    mounted: async function () {
        if (!this.lazyLoad) await this.loadThumbnail();
        else if (this.thumbnailLoader) {
            // The tile by its ref, not this.$el: the comments before it make the root a fragment in a development
            // build, where $el is a text node an IntersectionObserver refuses
            this.observedTile = this.$refs.tile;
            this.thumbnailLoader.visibility.observe(this.observedTile, visible => {
                this.inView = visible;
                if (visible) {
                    if (this.stale) this.refreshSize();
                    else this.loadThumbnail();
                } else if (this.imageTicket?.state === 'waiting') {
                    // Scrolled away before its turn: it asks again when it comes back (at the size of then)
                    if (this.thumbnail) this.stale = true;
                    this.cancelImageRequest();
                }
            });
        }
    },
    beforeUnmount() {
        if (this.observedTile) this.thumbnailLoader?.visibility.unobserve(this.observedTile);
        this.cancelImageRequest();
        this.clearRetryTimer();
    },
    methods: {
        // The thumbnail URL at the size the tile has now: the tile's size times the pixel ratio, not a fixed 256 px. A
        // retry names its number (&retry=N), which busts the browser cache of the failed response (the server ignores it).
        thumbnailUrl: function () {
            const url = thumbs.fetch(this.file.path, thumbnailRequestSize(this.size), this.file.entry.hash);
            return this.retryNumber > 0 ? `${stripRetryParam(url)}&retry=${this.retryNumber}` : url;
        },
        // Shows the thumbnail once the loader grants a slot (at once without a loader). The URL is built then, not
        // before: the size may change while the tile waits for its turn.
        showImage: function () {
            this.cancelImageRequest();
            if (!this.thumbnailLoader) {
                try {
                    this.applyImage(this.thumbnailUrl());
                } catch (e) {
                    this.failLoad(e);
                }
                return;
            }
            // The queue may grant the slot at once, inside enqueue()
            let ticket = null;
            let ended = false;
            ticket = this.thumbnailLoader.queue.enqueue(() => {
                let url;
                try {
                    url = this.thumbnailUrl();
                } catch (e) {
                    this.failLoad(e);
                    throw e; // the queue gives the slot to the next tile
                }
                if (this.applyImage(url)) return;
                // Nothing to load: the slot goes to the next tile
                ended = true;
                ticket?.release();
            });
            if (ended) ticket.release();
            else this.imageTicket = ticket;
        },
        // The <img> takes `url`, false when it already has it. A thumbnail shown stays until the new one has
        // loaded (the browser keeps the current image while the next one loads): a size change draws no spinner.
        applyImage: function (url) {
            this.loading = false;
            if (url === this.thumbnail) return false;
            this.thumbnail = url;
            return true;
        },
        // The size changed: the thumbnail shown comes again at the new size, the old one shown meanwhile. A request
        // still waiting for its turn takes the size of then.
        refreshSize: function () {
            this.stale = false;
            if (!this.thumbnail || this.imageTicket?.state === 'waiting') return;
            this.retryNumber = 0;
            this.clearRetryTimer();
            this.showImage();
        },
        clearRetryTimer: function () {
            if (!this.loadTimeout) return;
            clearTimeout(this.loadTimeout);
            this.loadTimeout = null;
        },
        cancelImageRequest: function () {
            if (!this.imageTicket) return;
            const waiting = this.imageTicket.state === 'waiting';
            this.imageTicket.cancel();
            this.imageTicket = null;
            // Never shown: the next visibility asks again
            if (waiting) this.loading = false;
        },
        // The image request ended (loaded or failed): its slot goes to the next tile
        releaseImageSlot: function () {
            // Not a request still waiting for its turn (the image of before ended meanwhile)
            if (this.imageTicket?.state === 'waiting') return;
            this.imageTicket?.release();
            this.imageTicket = null;
        },
        handleImageError: function () {
            this.releaseImageSlot();
            // Bounded retry: MAX_RETRIES retries with backoff (thumbRetryPolicy),
            // so a server-side failure costs <= 4 requests per tile instead of an
            // unbounded 5s retry loop that amplifies outages. A build that failed or
            // is on hold makes no thumbnail while the tile waits: the fallback shows
            // at once (a build that starts or succeeds later reloads the tile).
            if (this.thumbnail && this.thumbnail.startsWith("/orgs") && shouldRetry(this.retryNumber)
                && !isBuildStopped(this.buildState, this.file.entry)) {
                this.clearRetryTimer();
                const nextRetry = this.retryNumber + 1;
                this.loadTimeout = setTimeout(() => {
                    this.loadTimeout = null;
                    // The retry waits for a slot of the loader like any request, so failing thumbnails stay within
                    // its limit of requests at once
                    this.retryNumber = nextRetry;
                    this.showImage();
                }, retryDelayMs(this.retryNumber));
                return;
            }

            // Retries exhausted (or non-API URL): terminal fallback.
            this.clearRetryTimer();
            if (this.dataset && isBuildableType(this.file.entry.type)) {
                // Buildable entry: show the file icon and let the
                // queued/pending/failed badge explain the state (same rule as
                // the loadThumbnail catch branch).
                this.thumbnail = null;
                this.icon = this.file.icon;
                this.loading = false;
            } else {
                this.showError(new Error("Cannot load thumbnail (retries exceeded)"));
            }
        },
        handleImageLoad: function () {
            this.releaseImageSlot();
            // Confirmed load: recharge the retry budget ONLY. Deliberately does
            // NOT rewrite the bound URL — reassigning thumbnail would re-render
            // the <img>, refetch the stripped URL and re-arm the budget against
            // a possibly-still-broken server.
            this.retryNumber = 0;
        },
        showError: function (e) {
            console.warn(e);
            this.error = e.message;
            // The image that failed goes: left in place it shows as a broken image over the warning icon
            this.thumbnail = null;
            this.icon = "fa-solid fa-triangle-exclamation";
            this.loading = false;
        },
        loadThumbnail: async function (force = false) {
            if (force) {
                // Forced reload (e.g. build Succeeded): a file that exhausted its
                // retry budget while unbuilt gets a fresh budget now.
                this.retryNumber = 0;
                this.clearRetryTimer();
            }

            // Use single loading flag to prevent multiple calls
            if (this.loading) {
                return; // Already loading
            }
            if (!force && this.thumbnail && !this.error) {
                return; // Already loaded (unless forced)
            }
            if (!force && this.error) {
                return; // Skip if error (unless forced)
            }

            // A buildable file whose build is queued or runs shows its icon (under the clock or the spinner), and asks for no
            // thumbnail: the end of the build brings it (onBuildEnd)
            if (this.buildActive) {
                this.icon = this.file.icon;
                return;
            }

            // No thumbnail to ask for yet (a type without one, or a file that is not built: the server would answer 404):
            // the icon, and nothing of an earlier content on show. The entry that says it is built brings the thumbnail
            // (thumbnailReady)
            if (!this.thumbnailReady) {
                this.cancelImageRequest();
                this.thumbnail = null;
                this.icon = this.file.icon;
                this.loading = false;
                return;
            }

            this.loading = true;

            try {
                this.showImage();
            } catch (e) {
                this.failLoad(e);
            }
        },
        // No thumbnail URL for the file
        failLoad: function (e) {
            this.loading = false; // Reset loading state on error

            // For buildable files without a build yet, show the icon and let the
            // queued/pending badge explain the state instead of a perpetual spinner.
            if (this.dataset && isBuildableType(this.file.entry.type) && !this.buildState) {
                this.icon = this.file.icon;
            } else {
                this.showError(e);
            }
        },
        onClick: function (e) {
            Keyboard.updateState(e);
            this.$emit('clicked', this, Mouse.LEFT);
        },
        onRightClick: function (e) {
            Keyboard.updateState(e);
            this.$emit('clicked', this, Mouse.RIGHT);
        },
        onDblClick: function () {
            this.$emit("open", this);
        },

        // A build of the file ended (the shared build wait): a build that succeeded makes the thumbnail, so it loads
        // again with a fresh retry budget; one that failed leaves the icon, which the badge of the build explains
        onBuildEnd(end) {
            this.cancelImageRequest();
            this.thumbnail = null;
            this.error = null;
            this.loading = false;
            if (end.succeeded) {
                this.icon = null;
                this.loadThumbnail(true);
            } else {
                this.icon = this.file.icon;
            }
        }
    }
}
</script>

<style scoped>
.thumbnail {
    position: relative;
    width: 100%;
    margin: var(--tile-spacing);
    padding-top: var(--tile-spacing);
    padding-bottom: var(--tile-spacing);
    text-align: center;
    border-radius: var(--ddb-radius-sm);
    transition: 0.25s background-color ease;
}

/* A name wraps at its words (inside one only when it is longer than the tile) and stops after two lines.
   It always takes two lines, in em so that they follow the font size: the tile height is fixed.
   It keeps clear of the sides of the tile, where the outline of a selected or focused tile is drawn inside it:
   a name that fills its line (broken inside a word) ran under the outline. */
.thumbnail .thumbnail-label {
    padding-inline: var(--tile-spacing);
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--tile-label-lines);
    line-clamp: var(--tile-label-lines);
    line-height: var(--tile-label-line-height);
    height: calc(var(--tile-label-lines) * var(--tile-label-line-height) * 1em);
    overflow: hidden;
    overflow-wrap: anywhere;
}

.thumbnail:hover {
    background: var(--ddb-bg-hover);
    cursor: pointer;
}

.thumbnail:active {
    background: var(--ddb-border);
}

.thumbnail:focus-visible {
    outline: 2px solid var(--ddb-primary);
    outline-offset: -2px;
}

/* Selected: the primary tint, a 2px primary outline (3:1 or more against the page and
   against the hover grey) and a check badge; it is declared after :hover, so a selected tile keeps its tint
   under the pointer and never reads as hovered */
/* Cut (Ctrl+X) and not pasted yet: dimmed, as a file manager does */
.thumbnail.cut {
    opacity: 0.5;
}

.thumbnail.selected {
    background: var(--ddb-selected-bg);
    outline: 2px solid var(--ddb-primary);
    outline-offset: -2px;
}

.thumbnail .selected-badge {
    position: absolute;
    top: var(--ddb-spacing-xs);
    left: var(--ddb-spacing-xs);
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: var(--ddb-primary);
    color: var(--ddb-text-on-color);
    font-size: var(--ddb-font-size-sm);
    pointer-events: none;
}

.thumbnail .selected-badge i {
    margin: 0;
    line-height: 1;
}

.thumbnail .container {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    position: relative;
    pointer-events: none;
    margin-bottom: var(--tile-spacing);
}

/* .thumbnail .container.bordered - drop shadow removed */

/* The image fills the square box of the thumbnail and shows whole: a landscape photo is as wide as the
   tile, with the neutral background above and below it, not a smaller picture at the foot of the box */
.thumbnail .container img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: var(--ddb-bg-subtle);
}

.thumbnail .container img.hide {
    visibility: hidden;
}

.thumbnail .container i.icon-file {
    display: inline-block;
}

.thumbnail .icon.badge {
    font-size: var(--ddb-font-size-sm);
}

.thumbnail i.icon {
    margin: 0;
}

.thumbnail i.loading {
    position: absolute;
    top: 63%;
    left: 50%;
    margin-left: -0.5rem;
}

/* A file that builds: its type icon dimmed under the spinner, and the state in words at the foot of the tile */
.thumbnail .container i.icon-file.build-dimmed {
    opacity: 0.35;
}

.thumbnail .build-caption {
    position: absolute;
    bottom: var(--ddb-spacing-xs);
    left: 0;
    right: 0;
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text);
}

/* Build Status Badges */
.build-badge {
    position: absolute;
    top: var(--ddb-spacing-xs);
    right: var(--ddb-spacing-xs);
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-on-color);
    z-index: 10;
}

.build-badge.success {
    background-color: var(--ddb-success);
}

.build-badge.error {
    background-color: var(--ddb-danger);
}

/* Work that runs or waits its turn is the brand blue; a build that waits for files the user
   must add is the warning yellow, with dark text */
.build-badge.processing,
.build-badge.queued {
    background-color: var(--ddb-primary);
}

.build-badge.pending {
    background-color: var(--ddb-warning);
    color: var(--ddb-text-on-warning);
}

/* A file that nothing builds is neutral: it waits for the user, not for the server */
.build-badge.not-built {
    background-color: var(--ddb-text-secondary);
}

.build-badge i.icon {
    margin: 0 !important;
    font-size: var(--ddb-font-size-sm);
    width: auto;
    height: auto;
    line-height: 1;
}
</style>
