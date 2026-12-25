// @ts-check
/**
 * Local processing: photogrammetry in the browser of the user, in WebSfM, which the Registry serves beside the Hub.
 * What the server says of it, the name the Hub gives the action, and the project files it makes.
 */
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { extensionOf } from '@/libs/format';
import ddb from 'ddb';

/** The name of the action. */
export const LOCAL_PROCESSING_NAME = 'Process on this computer';

/** The name with the label of its release stage, as the menu and the window show it. */
export const LOCAL_PROCESSING_TITLE = `${LOCAL_PROCESSING_NAME} (Beta)`;

/** The settings of the server (/sys/features): off until it says it is on. */
export function localProcessingSettings() {
    const settings = reg.features.value(Features.LOCAL_PROCESSING);
    return {
        enabled: settings?.enabled === true,
        maxPhotos: /** @type {number|null} */ (settings?.maxPhotos ?? null),
        maxPhotosWithoutGpu: /** @type {number|null} */ (settings?.maxPhotosWithoutGpu ?? null)
    };
}

/** Whether the entry is a project file of WebSfM. @param {{ type?: number, path?: string }} entry */
export const isProjectFile = entry => !ddb.entry.isDirectory(entry) && extensionOf(entry?.path ?? '') === 'websfm';
