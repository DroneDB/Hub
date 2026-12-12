// @ts-check
/**
 * The text of a WKT definition read as text: its top-level node and what it states of the CRS itself (its name and
 * EPSG code). It imports nothing, so the pages that only name a CRS (the properties of a file) do not load proj4 and
 * the map libraries with it; crsProjection, which turns a definition into a projection, reads WKT through it.
 */

/**
 * The keyword of a WKT node and its members at the top level (as written), or null for text that is
 * not WKT (a proj string, a code). Quoted names may hold brackets and commas ("" is a quote in one).
 * @param {string} text
 * @returns {{ keyword: string, members: string[] } | null}
 */
export function wktNode(text) {
    const open = /^\s*([A-Z][A-Z0-9_]*)\s*[[(]/i.exec(text);
    if (!open) return null;
    /** @type {string[]} */
    const members = [];
    let depth = 0;
    let quoted = false;
    let start = open[0].length;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') i++;
            else if (c === '"') quoted = false;
        } else if (c === '"') {
            quoted = true;
        } else if (c === '[' || c === '(') {
            depth++;
        } else if (c === ']' || c === ')') {
            if (depth === 0) {
                members.push(text.slice(start, i).trim());
                return { keyword: open[1].toUpperCase(), members };
            }
            depth--;
        } else if (c === ',' && depth === 0) {
            members.push(text.slice(start, i).trim());
            start = i + 1;
        }
    }
    return null;
}

// The names a writer gives a CRS it has no name for (GDAL writes "unnamed", PROJ "unknown")
const NO_NAME = /^(unnamed|unknown)$/i;

/**
 * The name and the EPSG code a WKT definition states for the CRS itself (WKT 1 AUTHORITY["EPSG","32617"], WKT 2
 * ID["EPSG",32617]), as the top level of the definition writes them: the codes of its datum, its units and its
 * axes are not the CRS's. A writer's placeholder name ("unnamed", "unknown") is no name. Null for text that is not
 * WKT (a code, a proj string); a field the WKT does not state is null.
 * @param {unknown} text
 * @returns {{ name: string | null, epsg: number | null } | null}
 */
export function wktIdentity(text) {
    const node = typeof text === 'string' ? wktNode(text) : null;
    if (!node) return null;
    const quoted = /^"((?:[^"]|"")*)"$/.exec(node.members[0] ?? '');
    const name = quoted ? quoted[1].replace(/""/g, '"').trim() : '';
    let epsg = null;
    for (const member of node.members) {
        const id = wktNode(member);
        if (!id || (id.keyword !== 'AUTHORITY' && id.keyword !== 'ID')) continue;
        const [authority, code] = id.members.map(m => m.replace(/^"|"$/g, ''));
        if (authority.toUpperCase() === 'EPSG' && /^\d+$/.test(code)) epsg = Number(code);
    }
    return { name: name && !NO_NAME.test(name) ? name : null, epsg };
}
