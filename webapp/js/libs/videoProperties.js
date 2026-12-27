// @ts-check
/**
 * How the Hub words what libddb reads from a video: the duration, where the flight data came from, what the altitude is
 * measured from. The map popup and the entry details both read it, so a video is described the same way in both.
 */
import ddb from 'ddb';
import { formatDateTime } from '@/libs/format';

const T = ddb.entry.type;

// Where libddb took the flight data of a video from (its `telemetry` property)
const TELEMETRY_LABELS = Object.freeze({
    djmd: 'Embedded flight data',
    subtitle: 'Embedded subtitles',
    srt: 'SRT file',
    location: 'Start position only'
});

/**
 * Whether entries of this type are videos, with or without a position.
 * @param {number | string | null | undefined} type  an entry type (a string from a list response is read as its number)
 * @returns {boolean}
 */
export function isVideoType(type) {
    const id = Number(type);
    return id === T.VIDEO || id === T.GEOVIDEO;
}

/**
 * Whether the entry is a video whose flight is known: positions over its time, not only where it started.
 * @param {{ type?: number | string, properties?: { telemetry?: string } } | null | undefined} entry
 * @returns {boolean}
 */
export function hasFlight(entry) {
    const telemetry = entry?.properties?.telemetry;
    return Number(entry?.type) === T.GEOVIDEO && !!telemetry && telemetry !== 'location';
}

/**
 * Whether the video is encoded in H.265 / HEVC, which many desktop browsers cannot play.
 * @param {{ properties?: { videoCodec?: string } } | null | undefined} entry
 * @returns {boolean}
 */
export function isHevc(entry) {
    return entry?.properties?.videoCodec === 'hevc';
}

/**
 * The duration of a video as players write it: "0:43", "12:05", "1:02:03". Whole seconds that have passed.
 * @param {number | null | undefined} seconds
 * @returns {string} empty when the duration is not known
 */
export function formatVideoDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const two = value => String(value).padStart(2, '0');
    const tail = two(total % 60);
    return hours > 0 ? `${hours}:${two(minutes)}:${tail}` : `${minutes}:${tail}`;
}

/**
 * The source of the flight data in words. A source this Hub does not know is shown as libddb names it.
 * @param {string | null | undefined} source
 * @returns {string} empty when there is none
 */
export function telemetryLabel(source) {
    if (!source) return '';
    return Object.hasOwn(TELEMETRY_LABELS, source) ? TELEMETRY_LABELS[source] : String(source);
}

/**
 * What an altitude of the flight data is measured from.
 * @param {string | null | undefined} kind  the `altitudeKind` of the entry or of its track
 * @returns {'reported by the drone' | 'above take-off' | 'unknown datum'}
 */
export function altitudeKindLabel(kind) {
    if (kind === 'absolute') return 'reported by the drone';
    if (kind === 'aboveTakeoff') return 'above take-off';
    return 'unknown datum';
}

/**
 * The facts of a video that are shown beside it, in this order, only those the entry has: duration, resolution, capture
 * time, model, telemetry source and altitude kind.
 * @param {{ properties?: Record<string, any> } | null | undefined} entry
 * @returns {{ key: 'duration' | 'resolution' | 'captureTime' | 'model' | 'telemetry' | 'altitudeKind', label: string, value: string }[]}
 */
export function videoFacts(entry) {
    const p = entry?.properties ?? {};
    const facts = /** @type {ReturnType<typeof videoFacts>} */ ([]);
    const add = (/** @type {ReturnType<typeof videoFacts>[number]['key']} */ key, /** @type {string} */ label, /** @type {string} */ value) => {
        if (value) facts.push({ key, label, value });
    };
    add('duration', 'Duration', formatVideoDuration(p.duration));
    add('resolution', 'Resolution', p.width && p.height ? `${p.width} x ${p.height}` : '');
    add('captureTime', 'Capture time', p.captureTime ? formatDateTime(p.captureTime, { seconds: true }) : '');
    // libddb gives the make and a model without it ("DJI", "M3T")
    add('model', 'Model', [p.make, p.model].filter(Boolean).join(' '));
    add('telemetry', 'Telemetry source', telemetryLabel(p.telemetry));
    add('altitudeKind', 'Altitude reference', p.altitudeKind ? altitudeKindLabel(p.altitudeKind) : '');
    return facts;
}
