// @ts-check
/**
 * What the drawing viewer's export files are called.
 */
import ddb from 'ddb';

/**
 * `<file name without extension>-drawing.<extension>`: "plans/floor.dxf" is "floor-drawing.png".
 * @param {string} path  the path of the drawing in the dataset
 * @param {'png' | 'pdf'} extension
 * @returns {string}
 */
export function exportFileName(path, extension) {
    return `${ddb.pathutils.stem(path)}-drawing.${extension}`;
}
