// @ts-check
/**
 * What the Hub knows about the build of an entry comes from the entry itself: Registry lists the
 * artifacts that exist (libddb's build manifest) and the build status it could not leave out
 * ("queued": a build task waits for its turn, "building": a worker runs it, "pending", "failed",
 * "notBuilt": not built and no task builds it; a complete build has none). The Hangfire job of a
 * build says how far it is and why it failed, not whether its output exists (see buildManager.js).
 */

import { artifactsOf } from '@/libs/ddb/buildArtifacts';
import { isActiveState, isTerminalState } from '@/libs/tasks/taskStates';
import { copyListedMark, listedMark } from '@/libs/ddb/readOrder';
import { hasThumbnail, isBuildableType } from '@/libs/entryTypeCapabilities';
import { isVideoType } from '@/libs/videoProperties';

/**
 * The build job of an entry as the page has it (BuildManager.getBuildState): its task state and, for a task the page saw
 * end, the moment it saw that (libs/ddb/readOrder).
 * @typedef {{ currentState: string, endedMark?: number }} BuildJob
 */

/** The build fields Registry puts on an entry DTO (the ones a finished build changes). */
const BUILD_FIELDS = Object.freeze(['artifacts', 'buildStatus', 'buildMissingDependencies', 'buildAwaitingFiles']);

/**
 * Whether the entry's build is complete: it has artifacts and the server reports no build state
 * for it (a build that is queued, running, on hold or failed always has one).
 * @param {{ artifacts?: any[], buildStatus?: string } | null | undefined} entry
 * @returns {boolean}
 */
export function isBuilt(entry) {
    return artifactsOf(entry).length > 0 && !entry?.buildStatus;
}

/**
 * Whether the entry has a thumbnail, now or once it is built: its type has one, and a video holds a cover picture. A
 * view keeps room for the picture only then. The picture of a video is the cover stored in the file (`hasCover`); one
 * without it, or not read for it yet, never has a thumbnail, so none is waited for.
 * @param {{ type?: number | string, properties?: { hasCover?: boolean } } | null | undefined} entry
 * @returns {boolean}
 */
export function willHaveThumbnail(entry) {
    if (!entry || entry.type === undefined || !hasThumbnail(entry.type)) return false;
    return !isVideoType(entry.type) || entry.properties?.hasCover === true;
}

/**
 * Whether the thumbnail of the entry can be asked for now: it has one (willHaveThumbnail), and an entry of a type libddb
 * builds is built. Registry renders the thumbnail of such an entry from its build (a raster from its COG, though libddb
 * names the raster's thumbnail "file") and answers 404 until the build is complete, so until then the view shows the
 * type icon and asks once the entry says it is built (the listing read again when its build ends). A photo or an image
 * needs no build. The one rule of every view that shows a thumbnail of an entry.
 * @param {{ type?: number | string, artifacts?: any[], buildStatus?: string, properties?: { hasCover?: boolean } } | null | undefined} entry
 * @returns {boolean}
 */
export function canAskForThumbnail(entry) {
    return willHaveThumbnail(entry) && hasWhatItsBuildMakes(/** @type {NonNullable<typeof entry> & { type: number | string }} */ (entry));
}

/**
 * Whether what the build of the entry makes (its tiles, its thumbnail) exists: the entry is of a type libddb does not
 * build, or its build is complete. Registry answers 404 for it until then.
 * @param {{ type?: number | string, artifacts?: any[], buildStatus?: string }} entry
 * @returns {boolean}
 */
export function hasWhatItsBuildMakes(entry) {
    return !isBuildableType(/** @type {number | string} */ (entry.type)) || isBuilt(entry);
}

/** The statuses of an entry's build that are worth a badge. */
const BADGE_STATUSES = Object.freeze(['queued', 'pending', 'failed', 'notBuilt']);

/**
 * The status of an entry's build that is worth a badge: queued (a task waits for its turn), on hold (pending), failed,
 * or not built (no task builds it: the user builds it). A complete build, a running one (the spinner shows it) and an
 * entry that is not built by libddb have none.
 * @param {{ buildStatus?: string } | null | undefined} entry
 * @returns {'queued' | 'pending' | 'failed' | 'notBuilt' | null}
 */
export function entryBuildStatus(entry) {
    const status = entry?.buildStatus;
    return BADGE_STATUSES.includes(/** @type {string} */ (status))
        ? /** @type {'queued' | 'pending' | 'failed' | 'notBuilt'} */ (status)
        : null;
}

/**
 * Whether the build job of the entry is seen to end after the listing that gave the entry was asked for: what the job says
 * is then newer than the build status of the entry. Not when either moment is unknown (a task that had ended when the
 * page first read the task list, an entry the page made itself): the entry's word stands, as it did before.
 * @param {BuildJob | null | undefined} job
 * @param {any} entry
 */
function endedAfterListing(job, entry) {
    const listed = listedMark(entry);
    return !!job && isTerminalState(job.currentState) && typeof job.endedMark === 'number' && listed !== null
        && job.endedMark > listed;
}

/**
 * The build status the server listed for the entry, as far as it is the latest word: a 'queued' or 'building' listed
 * before the page saw the entry's build job end is older than that end, so it is no build under way any more (the job's
 * failure shows instead, and the entry is read again for the rest).
 * @param {BuildJob | null | undefined} job
 * @param {{ buildStatus?: string } | null | undefined} entry
 * @returns {string | undefined}
 */
function latestServerStatus(job, entry) {
    const status = entry?.buildStatus;
    if ((status === 'queued' || status === 'building') && endedAfterListing(job, entry)) return undefined;
    return status;
}

/**
 * The state of a build task in which a worker builds the file. Every other active state (Created, Indexing, Waiting,
 * Enqueued, Scheduled, Awaiting) waits for its turn, as the server's "queued" does.
 */
const RUNNING_STATE = 'Processing';

/**
 * Where a build of the entry that is under way stands: 'building' (a worker runs it), 'queued' (it waits for its turn), or
 * null when none is under way. Two sources say it: the build job of the entry that the page follows (polled, so fresher
 * than the listing) and the status the server lists, which also counts a build that runs under the path of a companion
 * file (the build of a .dbf is the build of its .shp), a build the page has no job of. A build that runs, by either
 * source, is 'building'. The latest word wins: the server's word stands over a job of the entry that ended before the
 * listing, and falls to one that the page saw end after the listing was asked for (latestServerStatus).
 * The one rule of every view that shows a build under way: the tile, the table, the details panel, the window of a file
 * that is not ready and the notice of a viewer.
 * @param {BuildJob | null | undefined} job  the build job of the entry, if any
 * @param {{ buildStatus?: string } | null | undefined} entry
 * @returns {'building' | 'queued' | null}
 */
export function activeBuildState(job, entry) {
    const byJob = job && isActiveState(job.currentState) ? (job.currentState === RUNNING_STATE ? 'building' : 'queued') : null;
    const status = latestServerStatus(job, entry);
    const byServer = status === 'building' || status === 'queued' ? status : null;
    if (byJob === 'building' || byServer === 'building') return 'building';
    return byJob ?? byServer;
}

/**
 * The build status to show for an entry: 'queued' while a build of it waits for its turn, nothing while one runs (the
 * spinner is shown), its job's failure, and otherwise what the entry says: a job that succeeded says nothing about
 * whether the build's output exists. A build the server lists as queued or running wins over a job of the entry that
 * failed before the listing; a job that the page saw fail after it wins over that listing.
 * @param {BuildJob | null | undefined} job  the build job of the entry, if any
 * @param {{ buildStatus?: string } | null | undefined} entry
 * @returns {'queued' | 'pending' | 'failed' | 'notBuilt' | null}
 */
export function shownBuildStatus(job, entry) {
    const active = activeBuildState(job, entry);
    if (active) return active === 'queued' ? 'queued' : null;
    if (job?.currentState === 'Failed') return 'failed';
    return entryBuildStatus({ buildStatus: latestServerStatus(job, entry) });
}

/**
 * The words of the build states, in one table keyed by the state `shownBuildState` gives: the badge, the caption of a tile
 * that builds and the tile's tooltip read it, so a state has one name everywhere.
 */
export const BUILD_WORDS = Object.freeze({
    built: 'Built',
    building: 'Building\u2026',
    queued: 'Queued',
    pending: 'On hold',
    failed: 'Failed',
    notBuilt: 'Not built'
});

/**
 * What a file that is not built and that no task builds tells the user: nothing builds it by itself, so the words say
 * who starts its build. The badge, its tooltip and the details panel read it.
 * @param {boolean} mayBuild  the user may build the file (the Build button is there)
 * @returns {string}
 */
export function notBuiltText(mayBuild) {
    return mayBuild
        ? 'Not built yet: click Build to build it.'
        : 'Not built yet: somebody who can write to the dataset can build it.';
}

/**
 * The state of the entry's build to put in words: 'building' (a worker runs it, by its job or by the server's word),
 * 'queued' (it waits for its turn), 'failed' (the job failed, or the entry says so), 'pending' (on hold), 'notBuilt' (no
 * task builds it), 'built' (the entry has its build), or null for an entry with no build to speak of. The badge status
 * (shownBuildStatus) and a build that runs, in one rule.
 * @param {BuildJob | null | undefined} job  the build job of the entry, if any
 * @param {{ buildStatus?: string, artifacts?: any[] } | null | undefined} entry
 * @returns {'failed' | 'building' | 'queued' | 'pending' | 'notBuilt' | 'built' | null}
 */
export function shownBuildState(job, entry) {
    if (activeBuildState(job, entry) === 'building') return 'building';
    return shownBuildStatus(job, entry) ?? (isBuilt(entry) ? 'built' : null);
}

/**
 * The word for the entry's build state ('Built', 'Building…', 'Queued', 'On hold', 'Failed', 'Not built'), or '' when
 * there is none.
 * @param {BuildJob | null | undefined} job
 * @param {{ buildStatus?: string, artifacts?: any[] } | null | undefined} entry
 */
export function buildWord(job, entry) {
    const state = shownBuildState(job, entry);
    return state ? BUILD_WORDS[state] : '';
}

/**
 * Whether no build of the entry is under way or coming: it failed, or it is on hold until the
 * user adds what it needs. What the build makes (a thumbnail, tiles) does not appear by itself.
 * @param {BuildJob | null | undefined} job  the build job of the entry, if any
 * @param {{ buildStatus?: string } | null | undefined} entry
 * @returns {boolean}
 */
export function isBuildStopped(job, entry) {
    const status = shownBuildStatus(job, entry);
    return status === 'failed' || status === 'pending';
}

/**
 * Copies the build fields of a fresh listing of an entry onto a held one (a field the server
 * omits is cleared), so what a build produced shows on the entry the page already has. The held entry is then as new as
 * the fresh listing (its read mark, libs/ddb/readOrder).
 * @param {Record<string, any>} held
 * @param {Record<string, any>} fresh
 */
export function applyBuildFields(held, fresh) {
    for (const field of BUILD_FIELDS) {
        if (fresh[field] === undefined) delete held[field];
        else held[field] = fresh[field];
    }
    copyListedMark(held, fresh);
}

/**
 * Lists an entry the page holds again and copies its build fields onto it. One that cannot be read keeps what it says.
 * @param {{ listOne: (path: string) => Promise<any> }} dataset
 * @param {Record<string, any>} held  reactive where a view follows its build
 */
export async function refreshBuildFields(dataset, held) {
    try {
        applyBuildFields(held, await dataset.listOne(held.path));
    } catch (error) {
        console.warn(`Could not read the build of ${held.path}:`, error);
    }
}

/**
 * The entry as the server reports it now. A listing is a snapshot: a build that finished after it
 * is not in it. A snapshot that already answers (`isEnough`) is used as it is; otherwise the entry
 * is listed again, once: one request however many artifacts the caller wants.
 * @template {{ path: string }} T
 * @param {{ listOne: (path: string) => Promise<any> }} dataset
 * @param {T} entry
 * @param {(entry: T) => boolean} isEnough
 * @returns {Promise<T>}
 */
export async function currentEntry(dataset, entry, isEnough) {
    return isEnough(entry) ? entry : dataset.listOne(entry.path);
}
