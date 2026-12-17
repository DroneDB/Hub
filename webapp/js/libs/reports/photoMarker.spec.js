/**
 * The marker of an annotation on its photos: one position rule for the live report, the annotation dialog and the PDF.
 */
import { describe, it, expect } from 'vitest';
import { markerPosition, photoSize } from './photoMarker';

describe('the marker', () => {
    const size = { width: 4000, height: 3000 };

    it('is the pixel over the size of the full image, as percentages', () => {
        expect(markerPosition([1000, 750], size)).toEqual({ left: 25, top: 25 });
        expect(markerPosition([0, 3000], size)).toEqual({ left: 0, top: 100 });
    });

    it('is none without a pixel, without the size of the image, or with a pixel outside the image', () => {
        expect(markerPosition(null, size)).toBeNull();
        expect(markerPosition(undefined, size)).toBeNull();
        expect(markerPosition([10, 10], null)).toBeNull();
        expect(markerPosition([10, 10], { width: 0, height: 0 })).toBeNull();
        expect(markerPosition([-1, 10], size)).toBeNull();
        expect(markerPosition([4001, 10], size)).toBeNull();
        expect(markerPosition([10], size)).toBeNull();
    });
});

describe('the size of a photo', () => {
    it('is the width and height of the entry', () => {
        expect(photoSize({ path: 'a.jpg', properties: { width: 4000, height: 3000, make: 'DJI' } })).toEqual({ width: 4000, height: 3000 });
    });

    it('is none for an entry without properties, or no entry', () => {
        expect(photoSize({ path: 'a.jpg' })).toBeNull();
        expect(photoSize(undefined)).toBeNull();
    });
});
