import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { formatVideoDuration, isHevc, isVideoType, videoFacts } from './videoProperties';

const T = ddb.entry.type;

describe('formatVideoDuration', () => {
    it.each([[0, '0:00'], [5.9, '0:05'], [65, '1:05'], [3599.9, '59:59'], [3723, '1:02:03']])('%s seconds: %s', (seconds, text) => {
        expect(formatVideoDuration(seconds)).toBe(text);
    });

    it('is empty for a duration that is not known', () => {
        for (const value of [undefined, null, NaN, -1, '12']) expect(formatVideoDuration(value)).toBe('');
    });
});

describe('videos', () => {
    it('are both video types, also when the type comes as text', () => {
        expect([T.VIDEO, T.GEOVIDEO, String(T.GEOVIDEO), T.IMAGE, undefined].map(isVideoType)).toEqual([true, true, true, false, false]);
    });

    it('in HEVC are told from the others', () => {
        expect(isHevc({ properties: { videoCodec: 'hevc' } })).toBe(true);
        expect(isHevc({ properties: { videoCodec: 'h264' } })).toBe(false);
        expect(isHevc({})).toBe(false);
    });
});

describe('videoFacts', () => {
    it('lists only the facts the entry has', () => {
        const keys = properties => videoFacts({ properties }).map(f => f.key);
        expect(keys({
            duration: 43.6, width: 1920, height: 1080, captureTime: 1700000000000, make: 'DJI', model: 'M3T', telemetry: 'djmd',
            altitudeKind: 'absolute', frameRate: 29.97, hasCover: true
        })).toEqual(['duration', 'resolution', 'captureTime', 'model', 'telemetry', 'altitudeKind']);
        expect(keys({ telemetry: 'location', captureTime: 0, width: 1920 })).toEqual(['telemetry']);
        expect(videoFacts(null)).toEqual([]);
    });
});
