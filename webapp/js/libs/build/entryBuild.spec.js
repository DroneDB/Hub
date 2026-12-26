import { describe, it, expect, vi } from 'vitest';
import { markListed, nextReadMark } from '@/libs/ddb/readOrder';
import { isBuilt, canAskForThumbnail, willHaveThumbnail, entryBuildStatus, shownBuildStatus, isBuildStopped, applyBuildFields, currentEntry, shownBuildState, buildWord, BUILD_WORDS, notBuiltText, activeBuildState } from './entryBuild';

const COG = { role: 'raster.cog', url: '/orgs/o/ds/d/build/h/cog/cog.tif', mediaType: 'image/tiff' };

describe('isBuilt', () => {
    it('is a build with artifacts and no build state (the server leaves a complete build without one)', () => {
        expect(isBuilt({ artifacts: [COG] })).toBe(true);
    });

    it('is not a build that has nothing yet, whatever a job did', () => {
        expect(isBuilt({})).toBe(false);
        expect(isBuilt({ artifacts: [] })).toBe(false);
        expect(isBuilt(null)).toBe(false);
    });

    it('is not a build the server says is queued, running, on hold, failed or not built, even when an older output remains', () => {
        for (const buildStatus of ['queued', 'building', 'pending', 'failed', 'notBuilt']) {
            expect(isBuilt({ artifacts: [COG], buildStatus })).toBe(false);
        }
    });
});

// The types as the fallback of the Hub has them (no features loaded): GeoRaster 4 and PointCloud 5 are built and have a
// thumbnail, GeoImage 3 and Image 6 have one from the file, Model 11 has none
describe('canAskForThumbnail', () => {
    it('asks for the thumbnail of a photo or an image at once: it needs no build', () => {
        expect(canAskForThumbnail({ type: 3 })).toBe(true);
        expect(canAskForThumbnail({ type: 6, buildStatus: 'failed' })).toBe(true);
    });

    it('asks for the thumbnail of a raster or a point cloud only once it is built (the Registry draws it from the build)', () => {
        for (const type of [4, 5]) {
            expect(canAskForThumbnail({ type }), `just uploaded ${type}`).toBe(false);
            for (const buildStatus of ['queued', 'building', 'pending', 'failed', 'notBuilt']) {
                expect(canAskForThumbnail({ type, buildStatus }), `${buildStatus} ${type}`).toBe(false);
                expect(canAskForThumbnail({ type, buildStatus, artifacts: [COG] }), `${buildStatus} ${type} with an older output`).toBe(false);
            }
            expect(canAskForThumbnail({ type, artifacts: [COG] }), `built ${type}`).toBe(true);
            // A type read from a listing as a string
            expect(canAskForThumbnail({ type: String(type), artifacts: [COG] })).toBe(true);
        }
    });

    it('asks for the cover picture of a video only when the video holds one', () => {
        const TRACK = { role: 'video.track', url: '/b/video/track.geojson' };
        for (const type of [9, 10]) {
            for (const properties of [undefined, {}, { hasCover: false }]) {
                expect(willHaveThumbnail({ type, properties, artifacts: [TRACK] }), `${type} ${JSON.stringify(properties)}`).toBe(false);
                expect(canAskForThumbnail({ type, properties, artifacts: [TRACK] })).toBe(false);
            }
        }
        const properties = { hasCover: true };
        expect(canAskForThumbnail({ type: 9, properties })).toBe(true);
        // A video with a position is built: room is kept for its picture, asked for once the build is complete
        expect(willHaveThumbnail({ type: 10, properties, buildStatus: 'queued' })).toBe(true);
        expect(canAskForThumbnail({ type: 10, properties, buildStatus: 'queued' })).toBe(false);
        expect(canAskForThumbnail({ type: 10, properties, artifacts: [TRACK] })).toBe(true);
    });

    it('never asks for a type without a thumbnail, or without an entry', () => {
        expect(canAskForThumbnail({ type: 11, artifacts: [COG] })).toBe(false);
        expect(canAskForThumbnail({})).toBe(false);
        expect(canAskForThumbnail(null)).toBe(false);
    });
});

describe('build status shown', () => {
    it('is the entry status worth a badge: queued, pending, failed or not built', () => {
        expect(entryBuildStatus({ buildStatus: 'queued' })).toBe('queued');
        expect(entryBuildStatus({ buildStatus: 'notBuilt' })).toBe('notBuilt');
        expect(entryBuildStatus({ buildStatus: 'pending' })).toBe('pending');
        expect(entryBuildStatus({ buildStatus: 'failed' })).toBe('failed');
        expect(entryBuildStatus({ buildStatus: 'building' })).toBeNull();
        expect(entryBuildStatus({})).toBeNull();
        expect(entryBuildStatus(undefined)).toBeNull();
    });

    it('is the failure of the job, the clock while a job waits, nothing while a job runs, and otherwise the entry', () => {
        expect(shownBuildStatus({ currentState: 'Failed' }, {})).toBe('failed');
        expect(shownBuildStatus({ currentState: 'Processing' }, { buildStatus: 'queued' })).toBeNull();
        expect(shownBuildStatus({ currentState: 'Enqueued' }, { buildStatus: 'pending' })).toBe('queued');
    });

    it('does not let a job that succeeded hide a build the entry says is on hold', () => {
        expect(shownBuildStatus({ currentState: 'Succeeded' }, { buildStatus: 'pending' })).toBe('pending');
        expect(shownBuildStatus({ currentState: 'Succeeded' }, { artifacts: [COG] })).toBeNull();
        expect(shownBuildStatus(null, { buildStatus: 'queued' })).toBe('queued');
    });

    // The server says "notBuilt" for a file that no task builds: it is no "queued" file, and a job of this page wins
    it('tells a file that nothing builds from a queued one, until a job of it runs', () => {
        expect(shownBuildStatus(null, { buildStatus: 'notBuilt' })).toBe('notBuilt');
        expect(shownBuildState(null, { buildStatus: 'notBuilt' })).toBe('notBuilt');
        expect(shownBuildState({ currentState: 'Enqueued' }, { buildStatus: 'notBuilt' })).toBe('queued');
        expect(shownBuildState({ currentState: 'Processing' }, { buildStatus: 'notBuilt' })).toBe('building');
        expect(buildWord(null, { buildStatus: 'notBuilt' })).toBe('Not built');
        expect(buildWord(null, { buildStatus: 'queued' })).toBe('Queued');
    });

    it('says who builds a file that nothing builds', () => {
        expect(notBuiltText(true)).toBe('Not built yet: click Build to build it.');
        expect(notBuiltText(false)).toBe('Not built yet: somebody who can write to the dataset can build it.');
    });
});

describe('isBuildStopped', () => {
    it('is a build that failed or is on hold', () => {
        expect(isBuildStopped(null, { buildStatus: 'failed' })).toBe(true);
        expect(isBuildStopped(null, { buildStatus: 'pending' })).toBe(true);
        expect(isBuildStopped({ currentState: 'Failed' }, {})).toBe(true);
    });

    it('is not a build that is queued, running or done, nor an entry without a build', () => {
        expect(isBuildStopped(null, { buildStatus: 'queued' })).toBe(false);
        expect(isBuildStopped({ currentState: 'Processing' }, { buildStatus: 'failed' })).toBe(false);
        expect(isBuildStopped({ currentState: 'Succeeded' }, {})).toBe(false);
        expect(isBuildStopped(null, {})).toBe(false);
    });
});

describe('applyBuildFields', () => {
    it('copies the build fields of a fresh listing and clears the ones the server omits', () => {
        const held = { path: 'a.tif', hash: 'h', buildStatus: 'pending', buildMissingDependencies: ['x'], buildAwaitingFiles: true, polygon_geom: { a: 1 } };
        applyBuildFields(held, { path: 'a.tif', hash: 'h2', artifacts: [COG] });
        expect(held).toEqual({ path: 'a.tif', hash: 'h', artifacts: [COG], polygon_geom: { a: 1 } });
        expect('buildStatus' in held).toBe(false);
        expect(isBuilt(held)).toBe(true);
    });
});

describe('currentEntry', () => {
    const stale = { path: 'a/ortho.tif', hash: 'h' };
    const fresh = { path: 'a/ortho.tif', hash: 'h', artifacts: [COG] };

    it('keeps a snapshot that already answers: no request', async () => {
        const dataset = { listOne: vi.fn() };
        expect(await currentEntry(dataset, fresh, e => !!e.artifacts)).toBe(fresh);
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('lists the entry again, once, when the snapshot does not answer (the build finished after the listing)', async () => {
        const dataset = { listOne: vi.fn(async () => fresh) };
        expect(await currentEntry(dataset, stale, e => !!e.artifacts)).toBe(fresh);
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
        expect(dataset.listOne).toHaveBeenCalledWith('a/ortho.tif');
    });

    it('does not hide a failed listing', async () => {
        const dataset = { listOne: vi.fn(async () => { throw new Error('Cannot find: a/ortho.tif'); }) };
        await expect(currentEntry(dataset, stale, () => false)).rejects.toThrow('Cannot find');
    });
});

describe('the words of the build states', () => {
    it('is one table: the badge, the caption and the tooltip read it', () => {
        expect(BUILD_WORDS).toEqual({
            built: 'Built', building: 'Building\u2026', queued: 'Queued', pending: 'On hold', failed: 'Failed', notBuilt: 'Not built'
        });
    });

    it('says a build that runs is Building…, whatever the entry says, and a job that failed is Failed', () => {
        expect(buildWord({ currentState: 'Processing' }, { buildStatus: 'queued' })).toBe('Building\u2026');
        expect(buildWord({ currentState: 'Processing' }, {})).toBe('Building\u2026');
        expect(buildWord({ currentState: 'Failed' }, { artifacts: [COG] })).toBe('Failed');
    });

    it('says what the entry says without a job: Built, Queued, On hold, Failed, and Building… when the server says it runs', () => {
        expect(buildWord(null, { artifacts: [COG] })).toBe('Built');
        expect(buildWord(null, { buildStatus: 'queued' })).toBe('Queued');
        expect(buildWord(null, { buildStatus: 'pending' })).toBe('On hold');
        expect(buildWord(null, { buildStatus: 'failed' })).toBe('Failed');
        expect(buildWord(null, { artifacts: [COG], buildStatus: 'building' })).toBe('Building\u2026');
    });

    it('has no word for an entry with no build, and a job that succeeded does not make one', () => {
        expect(shownBuildState(null, {})).toBeNull();
        expect(buildWord({ currentState: 'Succeeded' }, {})).toBe('');
        expect(buildWord({ currentState: 'Succeeded' }, { artifacts: [COG] })).toBe('Built');
    });
});

// A build task waits for its turn in every active state but Processing (the server's TaskStateCatalog: Created, Indexing,
// Waiting, Enqueued, Scheduled), and the server lists such a file as "queued"; a worker runs it in Processing, "building"
describe('a build that waits for its turn and one that runs', () => {
    const WAITING_STATES = ['Created', 'Indexing', 'Waiting', 'Enqueued', 'Scheduled', 'Awaiting'];

    it('is Queued, with the clock badge, in every state of a job that waits', () => {
        for (const currentState of WAITING_STATES) {
            for (const entry of [{}, { buildStatus: 'queued' }, { buildStatus: 'notBuilt' }, { artifacts: [COG] }]) {
                const job = { currentState };
                expect(activeBuildState(job, entry), `${currentState} ${JSON.stringify(entry)}`).toBe('queued');
                expect(shownBuildState(job, entry)).toBe('queued');
                expect(shownBuildStatus(job, entry)).toBe('queued');
                expect(buildWord(job, entry)).toBe('Queued');
                expect(isBuildStopped(job, entry)).toBe(false);
            }
        }
    });

    it('is Building… only while the job processes, with no badge (the spinner shows it)', () => {
        const job = { currentState: 'Processing' };
        for (const entry of [{}, { buildStatus: 'queued' }, { buildStatus: 'notBuilt' }]) {
            expect(activeBuildState(job, entry)).toBe('building');
            expect(shownBuildState(job, entry)).toBe('building');
            expect(shownBuildStatus(job, entry)).toBeNull();
            expect(buildWord(job, entry)).toBe('Building\u2026');
        }
    });

    // The server's word covers what the page has no job of: a build that runs under the path of a companion file, a
    // task queued by another page
    it('follows the server without a job: "queued" is Queued with the clock, "building" is Building…', () => {
        expect(activeBuildState(null, { buildStatus: 'queued' })).toBe('queued');
        expect(shownBuildStatus(null, { buildStatus: 'queued' })).toBe('queued');
        expect(buildWord(null, { buildStatus: 'queued' })).toBe('Queued');
        expect(activeBuildState(null, { buildStatus: 'building' })).toBe('building');
        expect(shownBuildStatus(null, { buildStatus: 'building' })).toBeNull();
        expect(buildWord(null, { buildStatus: 'building' })).toBe('Building\u2026');
        // A job of the file that ended says nothing against a build the server says is under way
        expect(buildWord({ currentState: 'Succeeded' }, { buildStatus: 'queued' })).toBe('Queued');
        expect(buildWord({ currentState: 'Succeeded' }, { buildStatus: 'building' })).toBe('Building\u2026');
    });

    it('is Building… when the server says a build runs while the job of the file waits (the build of a companion file)', () => {
        expect(activeBuildState({ currentState: 'Enqueued' }, { buildStatus: 'building' })).toBe('building');
        expect(buildWord({ currentState: 'Enqueued' }, { buildStatus: 'building' })).toBe('Building\u2026');
        expect(shownBuildStatus({ currentState: 'Enqueued' }, { buildStatus: 'building' })).toBeNull();
    });

    it('takes a build the server says is queued or running over a job of the file that failed before it', () => {
        expect(buildWord({ currentState: 'Failed' }, { buildStatus: 'queued' })).toBe('Queued');
        expect(shownBuildStatus({ currentState: 'Failed' }, { buildStatus: 'queued' })).toBe('queued');
        expect(buildWord({ currentState: 'Failed' }, { buildStatus: 'building' })).toBe('Building\u2026');
        expect(isBuildStopped({ currentState: 'Failed' }, { buildStatus: 'queued' })).toBe(false);
        // And a job that failed is Failed against any other word of the entry
        expect(buildWord({ currentState: 'Failed' }, { buildStatus: 'notBuilt' })).toBe('Failed');
    });

    // The latest word wins: a listing asked for before the page saw the job end is older than that end
    describe('a job seen to end after the listing of the entry', () => {
        const listedAt = (entry, mark) => markListed([entry], mark)[0];

        it('fails the build the listing said was under way, when the job failed after it', () => {
            for (const buildStatus of ['queued', 'building']) {
                const entry = listedAt({ buildStatus }, nextReadMark());
                const job = { currentState: 'Failed', endedMark: nextReadMark() };
                expect(activeBuildState(job, entry), buildStatus).toBeNull();
                expect(shownBuildStatus(job, entry), buildStatus).toBe('failed');
                expect(shownBuildState(job, entry), buildStatus).toBe('failed');
                expect(buildWord(job, entry), buildStatus).toBe('Failed');
                expect(isBuildStopped(job, entry), buildStatus).toBe(true);
            }
        });

        it('shows no build under way after a job that succeeded after the listing, until the entry is read again', () => {
            const entry = listedAt({ buildStatus: 'queued' }, nextReadMark());
            const job = { currentState: 'Succeeded', endedMark: nextReadMark() };
            expect(activeBuildState(job, entry)).toBeNull();
            expect(shownBuildStatus(job, entry)).toBeNull();
        });

        it('keeps the build the server lists as under way when that listing was asked for after the job ended', () => {
            const job = { currentState: 'Failed', endedMark: nextReadMark() };
            const entry = listedAt({ buildStatus: 'queued' }, nextReadMark());
            expect(activeBuildState(job, entry)).toBe('queued');
            expect(buildWord(job, entry)).toBe('Queued');
        });

        it('keeps the word of the server when either moment is not known', () => {
            expect(buildWord({ currentState: 'Failed' }, listedAt({ buildStatus: 'building' }, nextReadMark()))).toBe('Building\u2026');
            expect(buildWord({ currentState: 'Failed', endedMark: nextReadMark() }, { buildStatus: 'building' })).toBe('Building\u2026');
        });

        it('lets a job that runs win as before, whatever the moments', () => {
            const entry = listedAt({ buildStatus: 'queued' }, nextReadMark());
            expect(activeBuildState({ currentState: 'Processing' }, entry)).toBe('building');
        });

        it('takes the moment of the fresh listing onto the held entry with its build fields', () => {
            const held = listedAt({ path: 'a.tif', buildStatus: 'building' }, nextReadMark());
            const job = { currentState: 'Failed', endedMark: nextReadMark() };
            expect(buildWord(job, held)).toBe('Failed');
            applyBuildFields(held, listedAt({ path: 'a.tif', buildStatus: 'building' }, nextReadMark()));
            expect(buildWord(job, held)).toBe('Building\u2026');
            // The mark is no field of the entry: a copy, a JSON text and an equality check do not see it
            expect(Object.keys(held)).toEqual(['path', 'buildStatus']);
            expect(JSON.stringify(held)).toBe('{"path":"a.tif","buildStatus":"building"}');
        });
    });

    it('is no build under way after the job ended, or without a job and a status', () => {
        for (const currentState of ['Succeeded', 'Failed', 'Deleted']) expect(activeBuildState({ currentState }, {})).toBeNull();
        expect(activeBuildState(null, {})).toBeNull();
        expect(activeBuildState(null, { buildStatus: 'notBuilt' })).toBeNull();
        expect(activeBuildState(undefined, undefined)).toBeNull();
    });
});
