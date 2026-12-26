// @ts-check
/**
 * The flight tracks the Hub has read, by the address of their artifact: the map line and the video panel share one
 * request per track, and a track read once stays for the life of the page. `loadedVideoTrack` is reactive, so one who
 * failed to read a track gets it when another reads it later.
 */
import { shallowReactive } from 'vue';
import { ArtifactRole, artifactHref, findArtifactIn } from '@/libs/ddb/buildArtifacts';
import { parseVideoTrack } from '@/libs/map/videoTrack';

/** @typedef {import('@/libs/map/videoTrack').VideoTrack} VideoTrack */

/** The reads under way or done. @type {Map<string, Promise<VideoTrack | null>>} */
const reads = new Map();
/** The tracks those reads gave. @type {Map<string, VideoTrack>} */
const tracks = shallowReactive(new Map());

/**
 * The address of the flight track of an entry, or '' while it lists none (not built, or a build is under way).
 * @param {{ artifacts?: any[] } | null | undefined} entry
 * @returns {string}
 */
export function videoTrackUrl(entry) {
    const artifact = findArtifactIn(entry, ArtifactRole.VIDEO_TRACK);
    return artifact ? artifactHref(artifact) : '';
}

/**
 * The flight track of an entry. A read that fails (a server error, a dropped connection) is not kept, so the next ask
 * reads again; a document that is not a track is kept as none.
 * @param {{ Entry: (entry: any) => { readArtifactJson: (role: string) => Promise<any> } }} dataset
 * @param {{ artifacts?: any[] }} entry
 * @returns {Promise<VideoTrack | null>}
 */
export function readVideoTrack(dataset, entry) {
    const url = videoTrackUrl(entry);
    if (!url) return Promise.resolve(null);
    const held = reads.get(url);
    if (held) return held;
    /** @type {Promise<VideoTrack | null>} */
    const read = Promise.resolve(dataset.Entry(entry).readArtifactJson(ArtifactRole.VIDEO_TRACK)).then(document => {
        const track = document ? parseVideoTrack(document) : null;
        // Forgotten while it was read: the address belongs to the next build now
        if (reads.get(url) === read) {
            if (track) tracks.set(url, track);
            if (!document) reads.delete(url);
        }
        return track;
    });
    reads.set(url, read);
    return read;
}

/**
 * The track at an address when it has been read, whoever asked for it (reactive).
 * @param {string} url
 * @returns {VideoTrack | null}
 */
export function loadedVideoTrack(url) {
    return tracks.get(url) ?? null;
}

/**
 * Forgets a track: its artifact left the listing (the file is built again), and the next one can have the same address.
 * @param {string} url
 */
export function forgetVideoTrack(url) {
    reads.delete(url);
    tracks.delete(url);
}

/** Forgets every track (a spec that reuses an address). */
export function forgetVideoTracks() {
    reads.clear();
    tracks.clear();
}
