import BuildManager, { BUILD_STATES } from '@/libs/build/buildManager';
import { describeEntryPendingBuild, entryAwaitsFiles } from '@/libs/build/pendingBuild';
import { isBuildableType } from '@/libs/entryTypeCapabilities';
import { isBuilt, currentEntry, shownBuildStatus } from '@/libs/build/entryBuild';

function isBuildableFile(dataset, file) {
    if (!dataset) return false;
    return isBuildableType(file.entry.type);
}

function hasActiveBuild(dataset, file) {
    if (!dataset) return false;
    return BuildManager.hasActiveBuild(dataset, file.entry.path);
}

/**
 * Whether a build of the file can be offered: it is buildable, no build of it runs, and it does not wait for files
 * the dataset lacks (its build starts by itself when they are added; one started before then builds nothing).
 */
function canBuildFile(dataset, file) {
    return isBuildableFile(dataset, file) && !hasActiveBuild(dataset, file) && !entryAwaitsFiles(file.entry);
}

function isBuildLoading(dataset, file) {
    if (!dataset) return false;
    const buildState = BuildManager.getBuildState(dataset, file.entry.path);
    if (!buildState) return false;

    const activeStates = [BUILD_STATES.PROCESSING, BUILD_STATES.ENQUEUED, BUILD_STATES.SCHEDULED, BUILD_STATES.AWAITING, BUILD_STATES.CREATED];
    return activeStates.includes(buildState.currentState);
}

function getBuildBadge(dataset, file) {
    if (!dataset) return null;

    // The build job gives failures (and the spinner overlay covers a running build); whether the
    // build exists is on the entry: "ready" (built) is the default and never gets a badge.
    switch (shownBuildStatus(BuildManager.getBuildState(dataset, file.entry.path), file.entry)) {
        case 'failed':
            return 'fa-solid fa-circle-xmark build-failed';
        case 'pending':
            return 'fa-solid fa-triangle-exclamation build-pending';
        case 'queued':
            return 'fa-solid fa-clock build-queued';
        case 'notBuilt':
            return 'fa-solid fa-gear build-not-built';
        default:
            return null;
    }
}

/**
 * Human-readable tooltip/description for why a buildable file's badge is
 * shown. Single source of truth so Thumbnail, TableView, DetailPanel and
 * FileAvailabilityDialog never diverge on wording.
 */
function getBuildBadgeTooltip(dataset, file) {
    if (!dataset) return '';

    switch (shownBuildStatus(BuildManager.getBuildState(dataset, file.entry.path), file.entry)) {
        case 'failed':
            return 'Build failed';
        case 'pending':
            return describeEntryPendingBuild(file.entry).text;
        case 'queued':
            return 'Queued for processing';
        case 'notBuilt':
            return 'Not built yet: no build is queued for it';
        default:
            return '';
    }
}

async function buildFile(dataset, file) {
    await BuildManager.startBuild(dataset, file.entry.path, true);
}

/**
 * Whether a file has a complete build (artifacts listed, no build status) and none is running:
 * what the downloads of built files (BUILD_DOWNLOADS) need. A job that succeeded does not say it.
 */
function isBuildComplete(dataset, file) {
    if (!dataset) return false;
    return !BuildManager.hasActiveBuild(dataset, file.entry.path) && isBuilt(file.entry);
}

/**
 * Whether a buildable file is already built (a rebuild asks for confirmation, a build download
 * needs it). The entry the page holds answers when it lists a complete build; otherwise the
 * entry is listed again, once, so a build that finished after the listing is found (no probe of
 * the build folder).
 */
async function isFileBuilt(dataset, file) {
    if (!dataset) return false;
    if (BuildManager.hasActiveBuild(dataset, file.entry.path)) return false;

    try {
        return isBuilt(await currentEntry(dataset, file.entry, isBuilt));
    } catch (e) {
        console.warn(`Cannot tell whether ${file.entry.path} is built:`, e);
        return false;
    }
}

export {
    isBuildableFile,
    hasActiveBuild,
    canBuildFile,
    isBuildLoading,
    getBuildBadge,
    getBuildBadgeTooltip,
    buildFile,
    isBuildComplete,
    isFileBuilt
};
