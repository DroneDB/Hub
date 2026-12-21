import ddb from 'ddb';

/**
 * CAD drawings (.dxf, .dwg) take a coordinate system through their same-name .prj:
 * Tools › Set Coordinate System writes it.
 */
export function isCadDrawing(entry) {
    return !!entry && entry.type === ddb.entry.type.VECTOR && /\.(dxf|dwg)$/i.test(entry.path || '');
}

/** A DWG drawing: a binary format no browser library reads, which the server converts to DXF when it builds the entry. */
export function isDwgDrawing(entry) {
    return isCadDrawing(entry) && /\.dwg$/i.test(entry.path);
}

/** What the server receives: "local", or the input with a bare number read as an EPSG code. */
export function crsRequest(mode, input) {
    if (mode === 'local') return 'local';
    const value = (input || '').trim();
    return /^\d+$/.test(value) ? `EPSG:${value}` : value;
}

/**
 * What is wrong with the coordinate system the dialog would send, or null: only an empty text, which is not a request.
 * Every other text is the server's to judge (a number is read as an EPSG code by crsRequest first): the same rules read
 * every form of a coordinate system there, and its refusal is shown at the same field.
 * @param {string} request  the output of crsRequest('system', input)
 * @returns {string|null}
 */
export function crsProblem(request) {
    return (request || '').trim() === '' ? 'Enter a coordinate system.' : null;
}
