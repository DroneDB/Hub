// @ts-check
/**
 * The outputs a build left out because they could not be generated. A model build makes its bm3d
 * output and then its 3D Tiles; when the tiler fails on the file (an OBJ whose vertex colours do
 * not cover every vertex), libddb keeps the build, logs "<output> generation skipped for <path>:
 * <why>" and lists no 3D Tiles. The entry then looks like one built before 3D Tiles existed, which a
 * rebuild fixes, while here a rebuild fails the same way. libddb 2.8 records it on the entry
 * (buildWarnings, notGeneratedOutputOf); for an entry built by an older libddb, the build log is what
 * tells them apart.
 *
 * A leaf module (no other build/* imports).
 */

/**
 * @typedef {object} SkippedOutput
 * @property {string} output  the output libddb names ('3D Tiles')
 * @property {string} reason  why, in the words of the tool that failed ('' when the log does not say)
 */

const MARK = ' generation skipped for ';
const TOOL = '[ddb] ';

/**
 * Why an output failed, from the text libddb logged after the path: the exception the tool
 * reported (Obj2Tiles writes "!> Exception: ..."), else the first line of the error without the
 * server path of the file.
 * @param {string} text
 */
function reasonOf(text) {
    const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
    const exception = lines.filter(line => line.startsWith('!> Exception:')).pop();
    if (exception) return exception.replace(/^!> Exception:\s*/, '');
    const first = lines[0] || '';
    // "Could not build 3D Tiles for /server/path/file.obj: Obj2Tiles exited with code 1:"
    return first.replace(/^Could not build .+? for .+?: (?=\S)/, '').replace(/:\s*$/, '');
}

/**
 * Why a build failed, from the error of its task, or '' when it does not say. libddb writes "Could not build <output> for
 * <path>: <tool> exited with code <n>: <the end of the tool's output>", and a tool ends its output with the reason it
 * failed, after its progress lines ("bm3d: building <path> (0 s) bm3d: invalid input: The input holds no triangles:
 * <path>"): the reason is the last message of the tool, without its kind ("invalid input") and the path of the file.
 * @param {unknown} error  the error of the build task
 * @returns {string}
 */
export function failureReasonOf(error) {
    if (typeof error !== 'string' || !error.trim()) return '';
    // The lines of the tool's output are one text, but for the exception a tool writes on a line of its own
    let reason = reasonOf(error.includes('!> Exception:') ? error : error.replace(/\s*\n\s*/g, ' '));
    const exit = /^(\S+) exited with code -?\d+[^:]*:\s*/.exec(reason);
    if (exit) {
        const rest = reason.slice(exit[0].length);
        const mark = `${exit[1]}: `;
        const last = rest.lastIndexOf(mark);
        reason = last >= 0 ? rest.slice(last + mark.length) : rest;
    }
    return reason
        .replace(/^invalid input:\s*/i, '')
        // The path of the file at the end, as the server gives it ("[server path]...", or an absolute path)
        .replace(/:\s*(?:\[server path\]|\/|[A-Za-z]:[\\/]).*$/, '')
        .trim();
}

/**
 * The output the build of `path` skipped, read from the lines of its build log (the last mention
 * wins), or null when the log names none.
 * @param {unknown} lines  the `lines` of the task log
 * @param {string} path  the dataset path of the file
 * @param {(output: string) => boolean} [wanted]  the outputs looked for (a viewer cares only about
 *   the one it needs: a model viewer is not stopped by 3D Tiles it does not read); all by default
 * @returns {SkippedOutput | null}
 */
export function skippedOutputOf(lines, path, wanted = () => true) {
    if (!Array.isArray(lines) || !path) return null;
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = typeof lines[i] === 'string' ? lines[i] : '';
        const tool = line.indexOf(TOOL);
        const mark = line.indexOf(MARK + path);
        if (tool < 0 || mark < tool) continue;
        const rest = line.slice(mark + MARK.length + path.length);
        if (rest && !rest.startsWith(':') && !rest.startsWith(' (')) continue; // another file whose path starts with this one
        const output = line.slice(tool + TOOL.length, mark).trim();
        if (!wanted(output)) continue;
        return { output, reason: rest.startsWith(':') ? reasonOf(rest.slice(1)) : '' };
    }
    return null;
}
