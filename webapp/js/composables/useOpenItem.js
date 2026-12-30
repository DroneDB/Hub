/**
 * useOpenItem - what a double click on a dataset file does:
 * a folder opens, a viewer opens in a new tab once its build output exists (or the build
 * dialog explains why not), archives extract, text opens in the editor, PDFs in the
 * viewer, photos and videos in the lightbox, a file named as a 3D model that is none (isUnreadableModel) is said to
 * be one that cannot be opened, anything else opens in the browser (where a share link hides the download buttons, it is
 * said to have no preview).
 */
import ddb from 'ddb';
import emitter from '@/libs/eventBus';
import { openInBrowser } from '@/libs/openInBrowser';
import { cannotOpenAs, defaultViewFor, isUnreadableModel } from '@/libs/openItemDefaults';
import { isArchiveFile, isPhotoRaster } from '@/libs/entryTypes';
import { encodeVizParamsHash } from '@/libs/map/vizParamsHash';
import { notOnTheMap, tellNotOnTheMap } from '@/libs/map/notOnTheMap';
import { shouldOpenAsText, isPdfFile } from '@/libs/textFileUtils';
import FileAvailabilityChecker from '@/libs/build/fileAvailabilityChecker';
import { notGeneratedAlternative, viewerUrl } from '@/libs/views/viewLinks';
import { openModelSet } from '@/libs/modelSet';
import { can } from '@/libs/datasetPermissions';
import { canSetRasterCrs } from '@/libs/rasterCrs';
import { useNotify } from '@/composables/useNotify';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import FileAvailabilityDialog from '@/features/dataset/dialogs/FileAvailabilityDialog.vue';

const { pathutils } = ddb;

/**
 * @param {object} ctx
 * @param {any} ctx.dataset
 * @param {{ org: string, ds: string }} ctx.route
 * @param {import('vue').Ref<import('@/libs/datasetPermissions').Permissions>} ctx.permissions  the dataset's: opening an archive extracts it
 *   (`entry.upload`), which a user who may not upload does not get
 * @param {ReturnType<typeof import('./useDialogs').useDialogs>} ctx.dialogs
 * @param {ReturnType<typeof import('./useDatasetActions').useDatasetActions>} ctx.actions
 * @param {(node: any) => boolean} ctx.showInLightbox   false when the lightbox does not show it
 * @param {(node: any, options: any) => void} ctx.openPlantHealth  on the Map tab
 */
export function useOpenItem({ dataset, route, permissions, dialogs, actions, showInLightbox, openPlantHealth }) {
    const notify = useNotify();

    /**
     * The viewer route of an entry in a new tab (one tab per file and viewer).
     * @param {string} entryPath
     * @param {string} view
     * @param {string} [hash]  what the viewer reads after "#" (the style of Plant Health on the map)
     */
    function openViewer(entryPath, view, hash = '') {
        const [, path] = ddb.utils.datasetPathFromUri(entryPath);
        window.open(viewerUrl({ baseUrl: '', org: route.org, ds: route.ds, path, view }) + (hash ? `#${hash}` : ''), `${path}-${view}`);
    }

    function explainUnavailable(availability, node) {
        const dialog = dialogs.open(FileAvailabilityDialog, {
            show: true, dataset, entry: node.entry,
            title: availability.title, message: availability.message, status: availability.status,
            actions: availability.actions, buildState: availability.buildState, hint: availability.hint,
            // The build could not make what this viewer needs: the viewer that shows the file anyway (a model's model viewer)
            alternative: availability.status === 'not-generated' ? notGeneratedAlternative(route, node.entry) : null,
            // A file with no place on the map: who may edit gets the tool that sets its coordinate system
            canSetCrs: availability.status === 'no-crs' && canSetRasterCrs(permissions.value, [node.entry]),
            onSetCrs: () => {
                dialog.close();
                actions.setCrs(node);
            },
            onOpenAlternative: alternative => {
                dialog.close();
                openViewer(node.path, alternative.view);
            },
            onBuildStarted: entry => notify.info(`Build started for ${pathutils.basename(entry.path)}`, { summary: 'Build Started' }),
            // The job has ended: the viewer opens when the entry lists what it needs (a job that
            // succeeded can leave the build on hold), else the dialog says what is missing
            onBuildCompleted: async entry => {
                dialog.close();
                try {
                    const view = defaultViewFor(entry);
                    if (!view) return;
                    const availability = await FileAvailabilityChecker.check(dataset, entry, view);
                    if (!availability.available) {
                        explainUnavailable(availability, node);
                        return;
                    }
                    notify.success(`Build completed for ${entry.path}. Opening viewer...`, { summary: 'Build Completed' });
                    openViewer(node.path, view);
                } catch (e) {
                    actions.showError(e.message, 'Error');
                }
            },
            onBuildFailed: buildState => actions.showError(`Build failed for ${buildState.path}`, 'Build Error'),
            onTimeout: () => {
                dialog.close();
                actions.showError('Timeout while waiting for build completion. Please try again later.', 'Timeout');
            },
            onError: e => actions.showError(e, 'Error')
        });
    }

    // A file no viewer, editor or window shows. The browser would download it, which a share link that hides the
    // download buttons does not offer
    function openWithoutViewer(node) {
        if (useDatasetSessionStore().hideDownloads) notify.info('This file has no preview.');
        else openInBrowser(node.path);
    }

    /**
     * @param {{ path: string, entry: any, label?: string }} node  an explorer item
     * @param {string} [view]  a viewer ('map', 'pointcloud', ...); the type's default otherwise
     * @param {any} [options]  for 'planthealth'
     */
    async function openItem(node, view, options) {
        const entry = node.entry;
        // The metadata.xml of a model in blocks that is built is its entry point: it opens the whole model
        if (!view && node.modelSet?.built) {
            openModelSet(route, node.modelSet.folder);
            return;
        }
        if (ddb.entry.isDirectory(entry)) {
            emitter.emit('folderOpened', pathutils.getTree(entry.path));
            return;
        }
        // .3tz archives indexed as generic by older ddb open in the 3D viewer
        view = view || defaultViewFor(entry) || (/\.3tz$/i.test(entry.path || '') ? 'unified' : undefined);
        if (!view) {
            if (can('entry.upload', permissions.value) && isArchiveFile(entry)) actions.extract(node);
            else if (shouldOpenAsText(entry)) actions.editText(entry);
            else if (isPdfFile(entry)) actions.viewPdf(entry);
            // Said here, as the model viewer says it: the browser would download it in a window that closes itself
            else if (isUnreadableModel(entry)) notify.warn(`${cannotOpenAs(pathutils.basename(entry.path), 'a 3D model')}: DroneDB found no 3D model it can show in it.`, { summary: 'Cannot open' });
            else if (!showInLightbox(node)) openWithoutViewer(node);
            return;
        }
        // The Map tab draws a photo as a camera marker, with no tiles to style: Plant Health of a photo opens on the map of
        // the photo itself, which draws it as a raster, with the panel open (the address carries the file and the style)
        let hash = '';
        if (view === 'planthealth') {
            if (!isPhotoRaster(entry)) {
                openPlantHealth(node, options);
                return;
            }
            view = 'map';
            hash = encodeVizParamsHash(entry.path, options);
        }
        // Open Map on a point cloud with no place on the Earth: the map has nothing to draw, so it says so and offers the
        // viewer that shows the cloud as it is
        if (view === 'map' && notOnTheMap(entry)) {
            tellNotOnTheMap(notify, entry, () => openItem(node, 'pointcloud'));
            return;
        }
        try {
            const availability = await FileAvailabilityChecker.check(dataset, entry, view);
            if (availability.available) openViewer(node.path, view, hash);
            else explainUnavailable(availability, node);
        } catch (e) {
            actions.showError(e.message, 'Error');
        }
    }

    return { openItem };
}
