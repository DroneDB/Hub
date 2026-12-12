// @ts-check

/**
 * What the Merge Multispectral dialog shows of the check libddb ran on the band files: the
 * warnings, each said once, and the name the camera gives a band. (The file names are cut in the
 * middle by TruncatedName, which keeps the suffix that tells the bands apart: `_1` ... `_5`.)
 */

/**
 * The warnings of the check with the identical ones joined, in the order of their first
 * appearance: older libddb said "Cannot read geotransform" once for each band.
 *
 * @param {string[]} warnings
 * @returns {{ text: string, count: number }[]}
 */
export function groupWarnings(warnings) {
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const text of warnings) counts.set(text, (counts.get(text) || 0) + 1);
    return [...counts].map(([text, count]) => ({ text, count }));
}

/**
 * What the camera calls the band at `index` of the order in which the files were checked
 * ("Blue", "Red edge"), or an empty text when the check names no band.
 *
 * @param {{ alignment?: { bands?: { name?: string }[] } | null } | null | undefined} validation
 * @param {number} index
 * @returns {string}
 */
export function cameraBandName(validation, index) {
    return validation?.alignment?.bands?.[index]?.name || '';
}
