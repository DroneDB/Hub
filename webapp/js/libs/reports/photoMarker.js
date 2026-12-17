// @ts-check
/**
 * Where the "Approximate location" marker of an annotation goes on one of its photos: the one rule of the live report,
 * the annotation dialog and the PDF. Kept apart from libs/reports/annotationPhotos (which reads measurement documents)
 * so that the PDF layout worker loads only this.
 */

/** Whether a value is a pixel of an image: [x, y], two finite numbers. @param {any} pixel @returns {pixel is [number, number]} */
export const isPixel = pixel => Array.isArray(pixel) && pixel.length === 2 && pixel.every(n => typeof n === 'number' && Number.isFinite(n));

/**
 * Where the marker goes on a photo, as percentages of its width and height: the pixel the coverage query gave, over
 * the size of the full image. Null when there is no pixel, the size is not known, or the pixel is not inside the image.
 * @param {any} pixel
 * @param {{ width?: number, height?: number } | null | undefined} size  the dimensions of the full image
 * @returns {{ left: number, top: number } | null}
 */
export function markerPosition(pixel, size) {
    const width = Number(size?.width);
    const height = Number(size?.height);
    if (!isPixel(pixel) || !(width > 0) || !(height > 0)) return null;
    const [x, y] = pixel;
    if (x < 0 || y < 0 || x > width || y > height) return null;
    return { left: (x / width) * 100, top: (y / height) * 100 };
}

/**
 * The dimensions of the full image of a photo, from its entry in the dataset (the size markerPosition reads), or null
 * when the entry does not have them.
 * @param {any} entry
 * @returns {{ width: number, height: number } | null}
 */
export function photoSize(entry) {
    const properties = entry?.properties;
    return properties ? { width: properties.width, height: properties.height } : null;
}
