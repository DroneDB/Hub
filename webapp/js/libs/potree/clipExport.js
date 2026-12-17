// @ts-check
/**
 * The rules of the export of the clipped points of a point cloud, which the clip tools of the viewer and the export
 * dialog share: where the file can go, the name it is proposed under and the name a user typed made into one, what turns
 * the button off, the sentence that says what the file is, and the request that the two heavy tools take.
 *
 * Two tools make the file. `pointcloud-clip-export` writes it as the result of a task, which the browser downloads;
 * `pointcloud-clip` adds it to the dataset as a new file, for a user who can upload. A server offers either, or none (an
 * older Registry, or a tool an administrator turned off), so the targets follow what it offers (libs/tasks/taskTools).
 */
import { pathutils } from 'ddb';
import { crsLabel, copcCrsOf } from '@/libs/build/pointCloudCrs';
import { wktIdentity } from '@/libs/map/wktText';
import { entryNameProblem, namesClash, nameClashMessage } from '@/libs/nameRules';

/** The tool that makes the file as the result of a task, for the browser to download. */
export const CLIP_EXPORT_TOOL = 'pointcloud-clip-export';
/** The tool that adds the file to the dataset. */
export const CLIP_SAVE_TOOL = 'pointcloud-clip';

/** Where the file goes. */
export const ClipTarget = Object.freeze({ DOWNLOAD: 'download', DATASET: 'dataset' });

/** What the dialog calls the targets. */
export const CLIP_TARGET_LABELS = Object.freeze({
    [ClipTarget.DOWNLOAD]: 'My computer',
    [ClipTarget.DATASET]: 'This dataset, as a new file'
});

/** Which points go to the file. */
export const ClipKeep = Object.freeze({ INSIDE: 'inside', OUTSIDE: 'outside' });

/** The words of the one phase the tools report. */
export const CLIP_PHASES = Object.freeze({ clipping: 'Clipping the point cloud' });

/** What a name in the folder says when the file will replace it (the question comes with the click). */
export const REPLACE_NOTE = 'This file exists and will be replaced';

/** What the status says to a user who cannot read the tasks of the dataset while the download is made. */
export const KEEP_PAGE_OPEN = 'Keep this page open until the download starts.';

/** The title of the message that says an export is done. */
export const DONE_SUMMARY = 'Export ready';

/**
 * The targets a server and a user can use, in the order the dialog lists them.
 * @param {object} options
 * @param {(toolId: string) => boolean} options.offered  whether the server offers a tool
 * @param {boolean} options.canUpload  the user may add files to the dataset
 * @returns {string[]}  ClipTarget values
 */
export function availableClipTargets({ offered, canUpload }) {
    const targets = [];
    if (offered(CLIP_EXPORT_TOOL)) targets.push(ClipTarget.DOWNLOAD);
    if (canUpload && offered(CLIP_SAVE_TOOL)) targets.push(ClipTarget.DATASET);
    return targets;
}

/**
 * The target a dialog opens with: the dataset when it is available.
 * @param {string[]} targets
 * @returns {string}
 */
export function defaultClipTarget(targets) {
    return targets.includes(ClipTarget.DATASET) ? ClipTarget.DATASET : targets[0] ?? ClipTarget.DOWNLOAD;
}

/**
 * The side the dialog opens with: the points the view shows outside the volumes are the ones to export; any other view
 * (inside, highlight) is the inside.
 * @param {string} clipTask  the key of the clip task of the viewer
 */
export const defaultClipKeep = clipTask => (clipTask === 'SHOW_OUTSIDE' ? ClipKeep.OUTSIDE : ClipKeep.INSIDE);

/** The name of the source without its extension and without a final `.copc`. @param {string} sourcePath */
export function clipFileStem(sourcePath) {
    return pathutils.stem(sourcePath).replace(/\.copc$/i, '');
}

/** The name the file is proposed under: `<stem>_clip.laz`. @param {string} sourcePath */
export const proposedClipName = sourcePath => `${clipFileStem(sourcePath)}_clip.laz`;

/** The folder of the source, which the dialog proposes ('' for the root). @param {string} sourcePath */
export const sourceFolderOf = sourcePath => pathutils.getParentFolder(sourcePath) || '';

/**
 * The name a user typed as the file will be named: `.laz` added when it is not there, and a final `.copc` before it taken
 * off (a name that ends in `.copc.laz` is read as a COPC, which the clip file is not). Blank stays blank.
 * @param {string | null | undefined} typed
 * @returns {string}
 */
export function completeClipName(typed) {
    const stem = String(typed ?? '').trim().replace(/\.laz$/i, '').replace(/(\.copc)+$/i, '');
    return stem ? `${stem}.laz` : '';
}

/**
 * The dataset path of a file in a folder.
 * @param {string | null | undefined} folder  '' for the root; a trailing slash is ignored
 * @param {string} name
 */
export function clipOutputPath(folder, name) {
    const clean = String(folder ?? '').trim().replace(/\/+$/, '');
    return clean ? `${clean}/${name}` : name;
}

/**
 * What is wrong with the file name, or '': a name no entry can have and, for the dataset, the source itself and a folder of
 * that name. A file of that name is not a problem: it is replaced, after the question.
 * @param {object} options
 * @param {string} options.target  a ClipTarget
 * @param {string} options.name  the name as it will be sent (completeClipName)
 * @param {string} options.path  its path in the dataset
 * @param {string} options.sourcePath  the point cloud
 * @param {{ isFolder: boolean } | null} options.existing  what the folder has under that name
 * @returns {string}
 */
export function clipNameProblem({ target, name, path, sourcePath, existing }) {
    const syntax = entryNameProblem(name);
    if (syntax || target !== ClipTarget.DATASET) return syntax ?? '';
    if (namesClash(path, sourcePath)) return 'The clip file cannot replace its source';
    if (existing?.isFolder) return nameClashMessage(pathutils.basename(path));
    return '';
}

/**
 * What turns the Export button off, as its title, or '' when it is on.
 * @param {{ placing: boolean, running: boolean, polygons: number }} state  a box is being placed; an export of the viewer
 *   is queued or running; the number of clip polygons
 * @returns {string}
 */
export function clipExportRefusal({ placing, running, polygons }) {
    if (placing) return 'Place the clip box first';
    if (running) return 'An export is running';
    if (polygons > 0) return 'Polygon clip volumes cannot be exported. Remove them to export the boxes.';
    return '';
}

/**
 * The coordinate system of the clip file as people read it: the one the COPC states in its header (what the viewer
 * reads, and what the file is written in), else the one the build says the COPC is in.
 * @param {any} entry  the point cloud
 * @param {string | null | undefined} srs  the WKT of the COPC header, when it has one
 * @returns {string | null}  null when the cloud has none
 */
export function clipCrsOf(entry, srs) {
    if (!srs) return null;
    const stated = wktIdentity(srs);
    const built = copcCrsOf(entry);
    return (stated && crsLabel(stated)) ?? (built && crsLabel(built)) ?? 'the coordinate system of the cloud';
}

/**
 * What the dialog says of the file: that it is a LAZ with the points at full resolution, in which coordinate system,
 * and that the Filters of the side menu do not apply to it.
 * @param {string | null} crs  clipCrsOf
 */
export function clipFileNote(crs) {
    const where = crs ? `in ${crs}` : 'in the local coordinates of the cloud';
    return `LAZ with every point at full resolution, ${where}. Points hidden by the Filters of the side menu are exported too.`;
}

/**
 * The submit of a tool: the source is the path of the task and of its parameters, which both tools take, with the boxes
 * as the clip volumes the viewer has them.
 * @param {object} options
 * @param {string} options.target  a ClipTarget
 * @param {string} options.sourcePath
 * @param {string} options.keep  a ClipKeep
 * @param {'any' | 'all'} options.match
 * @param {{ center: number[], axes: number[][] }[]} options.boxes
 * @param {string} options.name  the file name (completeClipName)
 * @param {string} [options.output]  the dataset path of the file, for the dataset target
 * @param {boolean} [options.overwrite]  replace a file that is there, for the dataset target
 * @returns {{ toolId: string, path: string, params: Record<string, any> }}
 */
export function clipRequest({ target, sourcePath, keep, match, boxes, name, output = name, overwrite = false }) {
    const common = { path: sourcePath, keep, match, boxes };
    return target === ClipTarget.DATASET
        ? { toolId: CLIP_SAVE_TOOL, path: sourcePath, params: { ...common, output, overwrite } }
        : { toolId: CLIP_EXPORT_TOOL, path: sourcePath, params: { ...common, fileName: name } };
}

/**
 * What a finished export says, as the text of the message "Export ready": the file name of a download, the path of a file
 * in the dataset.
 * @param {string} target  a ClipTarget
 * @param {{ name: string, output: string }} file
 */
export const clipDoneText = (target, { name, output }) => (target === ClipTarget.DATASET ? `Saved in the dataset: ${output}` : name);
