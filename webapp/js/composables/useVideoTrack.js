// @ts-check
/**
 * useVideoTrack - the flight track of the video in the player: read from the build of the entry, taken when that build
 * ends, and asked at the time of the video for the position of the drone and what it recorded there.
 *
 *   const flight = useVideoTrack({ dataset: () => props.dataset, file: () => props.file });
 *   flight.time.value = video.currentTime;    // then flight.marker and flight.values follow
 *
 * `state` is what the player says of the track:
 *   'loading'      it is being read;
 *   'preparing'    its build waits or runs;
 *   'unavailable'  its build failed or there is none, or it cannot be read;
 *   'unmatched'    it was read, but its times are not those of the video;
 *   'loaded'       it follows the video.
 * The video plays whatever the state. A track that could not be read is taken when the map reads it later, or when the
 * user asks again (`readAgain`).
 */
import { computed, ref, watch } from 'vue';
import { useBuildCompletion } from '@/composables/useBuildCompletion';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { activeBuildState, refreshBuildFields } from '@/libs/build/entryBuild';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import { forgetVideoTrack, loadedVideoTrack, readVideoTrack, videoTrackUrl } from '@/libs/map/videoTrackStore';
import { timeNear, valuesAt } from '@/libs/map/videoTrack';

/**
 * @param {{ dataset: () => any, file: () => any }} options  the ddb Dataset and the explorer item of the
 *   video, whose entry is reactive (its build fields are read again in place)
 */
export function useVideoTrack({ dataset, file }) {
    const entry = computed(() => file()?.entry ?? null);
    const url = computed(() => videoTrackUrl(entry.value));
    const track = computed(() => loadedVideoTrack(url.value));
    /** Whether the last read made here gave no track */
    const failed = ref(false);
    const checking = ref(false);
    /** The time of the video, in seconds */
    const time = ref(0);

    // Lists the entry again and copies its build fields onto the one on show, so the map draws the new track too
    async function refresh() {
        const held = entry.value;
        if (!held || !dataset()) return;
        checking.value = true;
        await refreshBuildFields(dataset(), held);
        checking.value = false;
    }

    const latest = useLatestOnly();
    async function read() {
        const current = latest();
        failed.value = false;
        if (!url.value || !dataset()) return;
        const found = await readVideoTrack(dataset(), entry.value);
        if (current()) failed.value = !found;
    }
    watch(url, (next, previous) => {
        // Built again: the track of the next build is read anew
        if (previous && !next) forgetVideoTrack(previous);
        read();
    }, { immediate: true });

    /** Reads the track again when it could not be read. */
    function readAgain() {
        if (failed.value && !track.value) read();
    }

    // The builds are followed only while there is no track to read
    const { buildState } = useBuildCompletion(() => (url.value ? null : dataset()), () => (entry.value ? [entry.value.path] : []),
        refresh, { once: true });
    // The listing that gave the entry can predate the end of its build
    if (!url.value) refresh();

    const state = computed(() => {
        if (track.value) return track.value.timeMapped ? 'loaded' : 'unmatched';
        if (url.value) return failed.value || !dataset() ? 'unavailable' : 'loading';
        if (activeBuildState(buildState.value, entry.value)) return 'preparing';
        return checking.value ? 'loading' : 'unavailable';
    });
    /** Whether the track has a marker that moves with the time: a single position has none */
    const moving = computed(() => state.value === 'loaded' && !!track.value?.t);
    const values = computed(() => (state.value === 'loaded' && track.value ? valuesAt(track.value, time.value) : null));
    /** Where the marker of the drone is, or null where the track says nothing (a gap, before or after the flight) */
    const marker = computed(() => {
        if (state.value === 'loaded') return values.value ? { position: values.value.position, heading: values.value.heading } : null;
        const start = pointLonLat(entry.value?.point_geom);
        return start ? { position: start.slice(0, 2), heading: null } : null;
    });
    /** The first and last time of a moving track, else null */
    const range = computed(() => {
        const t = moving.value ? track.value?.t : null;
        return t ? [t[0], t[t.length - 1]] : null;
    });

    /**
     * The time of the sample nearest to a position of the map, or null when the track does not drive the video.
     * @param {number[]} lonLat
     */
    const timeAt = lonLat => (moving.value && track.value ? timeNear(track.value, lonLat) : null);

    return { track, state, time, moving, values, marker, range, timeAt, readAgain };
}
