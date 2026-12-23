// @ts-check
/**
 * The options of OpenDroneMap whose value is a JSON or GeoJSON document, which the user can take from a file of the
 * dataset.
 */
export const FILE_OPTIONS = Object.freeze(['boundary', 'cameras']);

/** The largest file read into an option, in bytes. */
export const MAX_OPTION_FILE_BYTES = 1024 * 1024;

/** @param {string} path */
export const isOptionFile = path => /\.(geo)?json$/i.test(path);

/**
 * The value an option takes from a file: its JSON on one line.
 * @param {{ getFileContents: (path: string) => Promise<string> }} dataset
 * @param {{ path: string, size?: number }} file
 * @returns {Promise<string>} rejects with the sentence to show when the file cannot be used
 */
export async function readOptionFile(dataset, { path, size = 0 }) {
    if (size > MAX_OPTION_FILE_BYTES) throw new Error('The file is larger than 1 MB.');
    const text = await dataset.getFileContents(path);
    try {
        return JSON.stringify(JSON.parse(text));
    } catch {
        throw new Error('The file is not valid JSON.');
    }
}
