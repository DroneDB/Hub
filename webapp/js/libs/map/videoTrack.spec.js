/**
 * The math of a flight track: which documents are one, where the drone was at a time of the video, what stands in for a
 * value that was not recorded, and the sample nearest to a place of the map.
 */
import { describe, it, expect } from 'vitest';
import { haversineMeters } from '@/libs/map/flightPath';
import { lerpAngle, locateTime, nearestSample, parseVideoTrack, timeNear, valuesAt } from './videoTrack';
import { POINT_DOCUMENT, trackDocument } from './videoTrack.fixtures';

const parse = (times, options) => parseVideoTrack(trackDocument(times, options));
const changed = change => {
    const document = trackDocument([0, 1, 2]);
    change(document);
    return document;
};

describe('parseVideoTrack', () => {
    it.each([
        ['no Feature', changed(d => { d.type = 'FeatureCollection'; })],
        ['another geometry', changed(d => { d.geometry.type = 'Polygon'; })],
        ['a LineString of one position', trackDocument([0])],
        ['a position outside the globe', changed(d => { d.geometry.coordinates[1] = [200, 45]; })],
        ['times of another length', changed(d => { d.properties.t = [0, 1]; })],
        ['times that do not increase', changed(d => { d.properties.t = [0, 1, 1]; })],
        ['no times', changed(d => { delete d.properties.t; })],
        ['nothing', null]
    ])('refuses %s', (_, document) => {
        expect(parseVideoTrack(document)).toBeNull();
    });

    it('leaves out a channel of another length and keeps altitudes only when every position has one', () => {
        const track = parseVideoTrack(changed(d => {
            d.properties.relAlt = [1, 2];
            d.geometry.coordinates[1] = [9, 45];
        }));
        expect(track.relAlt).toBeNull();
        expect(track.z).toBeNull();
    });
});

describe('the time on a track', () => {
    // Samples at 10..12 s, a gap, samples at 20..21 s
    const track = parse([10, 11, 12, 20, 21]);

    it('splits the track where positions are more than 3 s apart, not at 3 s', () => {
        expect(track.segments).toEqual([[0, 2], [3, 4]]);
        expect(parse([0, 3, 6]).segments).toEqual([[0, 2]]);
    });

    it.each([
        ['between two samples', 10.25, { i: 0, f: 0.25 }],
        ['3 s before the first sample', 7, { i: 0, f: 0 }],
        ['earlier than that', 6.9, null],
        ['on the last sample before a gap', 12, { i: 2, f: 0 }],
        ['inside the gap', 16, null],
        ['3 s after the last sample', 24, { i: 4, f: 0 }],
        ['later than that', 24.1, null]
    ])('%s', (_, time, at) => {
        expect(locateTime(track, time)).toEqual(at);
    });

    it('has a position between two samples, and nothing in a gap', () => {
        expect(valuesAt(track, 10.5).position[0]).toBeCloseTo(9.00105, 8);
        expect(valuesAt(track, 16)).toBeNull();
    });
});

describe('the values of a track', () => {
    it.each([[179, -179, 0.5, 180], [-179, 179, 0.25, -179.5], [10, 350, 0.5, 0], [0, 90, 0.5, 45]])(
        'turns from %s to %s along the shorter arc', (a, b, f, angle) => {
            expect(lerpAngle(a, b, f)).toBeCloseTo(angle, 8);
        });

    it('interpolates a yaw across 180 degrees', () => {
        const track = parse([0, 1], { properties: { gimbalYaw: [179, -179] } });
        expect(valuesAt(track, 0.75).heading).toBeCloseTo(-179.5, 8);
    });

    it('takes the direction from the camera, else from the drone, else from the course over ground', () => {
        // East along a parallel, fast enough for its course to say something (about 7.9 m/s)
        const track = parse([0, 1, 2, 3], { properties: { gimbalYaw: [10, null, null, null], droneYaw: [20, 30, null, null] } });
        expect(valuesAt(track, 0).heading).toBe(10);
        expect(valuesAt(track, 1).heading).toBe(30);
        expect(valuesAt(track, 2).heading).toBeCloseTo(90, 1);
        // Between a sample that has the value and one that has none, the nearer one's
        expect(valuesAt(track, 0.25).heading).toBe(10);
        expect(valuesAt(track, 0.75).heading).toBe(27.5);
    });

    it('has no direction for a drone that hovers, or for a part of the track shorter than a second', () => {
        expect(valuesAt(parse([0, 1, 2], { step: 0.000001 }), 1).heading).toBeNull();
        const short = valuesAt(parse([0, 0.5]), 0);
        expect([short.heading, short.speed]).toEqual([null, null]);
    });

    it.each([[0], [1.5], [4]])('has the speed from positions a second or more apart, at %s s', time => {
        const track = parse([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
        const perSecond = haversineMeters([9, 45], [9.0001, 45]);
        expect(valuesAt(track, time).speed).toBeCloseTo(perSecond, 3);
    });

    it.each([
        ['above take-off when the track has it', { properties: { relAlt: [100, 100] } }, { value: 100, label: 'above take-off' }],
        ['as the drone reports it', {}, { value: 300, label: 'reported by the drone' }],
        ['above take-off for such an altitude', { properties: { altitudeKind: 'aboveTakeoff' } }, { value: 300, label: 'above take-off' }],
        ['of an unknown datum', { properties: { altitudeKind: 'unknown' } }, { value: 300, label: 'unknown datum' }],
        ['not there without altitudes', { altitude: null }, null]
    ])('says the altitude %s', (_, options, altitude) => {
        expect(valuesAt(parse([0, 1], options), 0).altitude).toEqual(altitude);
    });

    it('has one place for a track of one position, whatever the time, and no speed', () => {
        const values = valuesAt(parseVideoTrack(POINT_DOCUMENT), 42);
        expect(values).toMatchObject({ position: [9, 45], speed: null, heading: null, altitude: { value: 120, label: 'unknown datum' } });
    });
});

describe('the sample nearest to a place', () => {
    const track = parse([0, 1, 2, 3]);

    it('is found, with its time when the track drives the video', () => {
        expect(nearestSample(track, [9.00021, 45.001])).toBe(2);
        expect(timeNear(track, [9.00021, 45.001])).toBe(2);
    });

    it('has no time where the times are not those of the video, or there are none', () => {
        expect(timeNear(parse([0, 1], { properties: { timeMapped: false } }), [9, 45])).toBeNull();
        expect(timeNear(parseVideoTrack(POINT_DOCUMENT), [9, 45])).toBeNull();
    });
});
