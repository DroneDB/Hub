// @ts-check
/**
 * useViewerEntry - the file a viewer route shows: loads the entry named by the route
 * (/r/:org/:ds/view/:encodedPath/<viewer>), checks its type with one message, reads the
 * dataset permissions, selects the file in the session store, puts the dataset's root entry there (the
 * breadcrumb of the header names the dataset from it) and sets the page title.
 *
 *   setup() {
 *       return useViewerEntry({ types: [ddb.entry.type.MODEL], typeLabel: 'a 3D model', title: 'Model' });
 *   }
 *   async mounted() { if (await this.entryLoaded) this.startViewer(); }
 *
 * Returns refs, so they are reactive in templates and Options-API code alike: `entry`,
 * `dataset`, `ddbURI`, `permissions` (those of the dataset: the viewer asks `can(action, permissions.value)` for what
 * it shows), `loading`, `error` (the view's
 * one error, shown by ViewerShell), `loadError` (the error the entry did not load with, for
 * ViewerShell's `load-error`: a missing file or dataset, no access, sign in, a link whose path
 * cannot be read give its page state) and `entryLoaded`, a promise of whether the entry
 * loaded and has an accepted type.
 *
 * A viewer whose file is not named by the route (a saved view names it in its data) passes
 * `path`: the dataset path, or a getter, ref or promise of it. A path that turns out to be
 * empty means there is nothing to load: no request is made, no error is set, and `entryLoaded`
 * is false. `allowMissing` lets a file that is not in the dataset load as `entry = null` (the
 * rest of the viewer still opens, and `entryLoaded` is true); other failures stay errors.
 * `title: null` leaves the page title to the caller. A viewer that shows folders says so with `acceptsRoot`: an address
 * that names the dataset root then gives a folder entry with an empty path and the name of the dataset as its `label`; for
 * any other viewer it is a link that is not valid.
 */
import { onBeforeUnmount, ref, shallowRef, unref } from 'vue';
import { useRoute } from 'vue-router';
import ddb from 'ddb';
import reg from '@/libs/api/sharedRegistry';
import { filePathOfRoute, isRootViewer } from '@/libs/dataset/datasetLinks';
import { setTitle } from '@/libs/utils';
import { ApiError, InvalidLinkError, isNotFound } from '@/libs/ddb/apiError';
import { permissionsOf, NO_PERMISSIONS } from '@/libs/datasetPermissions';
import { cannotOpenAs } from '@/libs/openItemDefaults';
import { useDatasetSessionStore } from '@/stores/datasetSession';

/**
 * @param {object} options
 * @param {string[]} [options.types]   accepted entry types (any when omitted)
 * @param {(entry: any) => boolean} [options.accepts]  a further test of the entry (the map: canOpenInMap)
 * @param {string} [options.typeLabel] "a 3D model": the error says the file "cannot be opened as <typeLabel>"
 * @param {string|null} options.title  page title suffix ("<file> - <title>"); null leaves the title alone
 * @param {string|import('vue').Ref<string|null>|Promise<string|null>|(() => string|null|Promise<string|null>)} [options.path]
 *   the dataset path of the file, when the route does not name it (its `encodedPath` is used by default)
 * @param {boolean} [options.allowMissing]  a file that is not in the dataset loads as `entry = null`, not as an error
 * @param {boolean} [options.acceptsRoot]  the viewer shows the dataset root too, as a folder
 */
export function useViewerEntry({ types, accepts, typeLabel = 'this view', title, path: pathOption, allowMissing = false, acceptsRoot = false }) {
    const route = useRoute();
    const entry = shallowRef(null);
    const dataset = shallowRef(null);
    const ddbURI = ref('');
    /** @type {import('vue').Ref<import('@/libs/datasetPermissions').Permissions>} */
    const permissions = ref({ ...NO_PERMISSIONS });
    const loading = ref(true);
    const error = ref('');
    /** @type {import('vue').ShallowRef<unknown>} */
    const loadError = shallowRef(null);
    const session = useDatasetSessionStore();
    // The dataset's root entry this viewer put in the session, taken out when the viewer goes
    let sessionRoot = null;
    // A dataset.info() that resolves after the viewer went must not put its root entry in the session: nothing would
    // take it out, and the breadcrumb of the next page would name this dataset
    let unmounted = false;
    onBeforeUnmount(() => {
        unmounted = true;
        if (sessionRoot && session.rootEntry === sessionRoot) session.setRootEntry(null);
    });

    /** The dataset path of the file ('' is the dataset root), or null when the caller has none to load. */
    async function filePath() {
        if (pathOption === undefined) {
            const path = filePathOfRoute(route);
            // A link cut short or edited by hand
            if (!path && !(acceptsRoot && isRootViewer(route))) throw new InvalidLinkError('This link is not valid: the file path in the address cannot be read.');
            return path;
        }
        return (await (typeof pathOption === 'function' ? pathOption() : unref(pathOption))) || null;
    }

    /** The Registry answers an empty listing, which listOne reports as a plain error, for a file that is not there. */
    const isMissing = (/** @type {unknown} */ e) => !(e instanceof ApiError) || isNotFound(e);

    /** @returns {Promise<boolean>} whether there was a file to load */
    async function load() {
        const { org, ds: slug } = route.params;
        const path = await filePath();
        if (path === null) return false;
        const ds = reg.Organization(String(org)).Dataset(String(slug));
        ddbURI.value = ds.remoteUri(path);
        // The root is no entry of a listing: the dataset itself says whether it is there
        const atRoot = path === '';
        let e = null;
        try {
            if (!atRoot) e = await ds.listOne(path);
        } catch (listError) {
            if (allowMissing && isMissing(listError)) {
                // The viewer opens without it
            } else if (!(listError instanceof ApiError)) {
                // An empty listing: the file is not there (its page state, not found)
                throw new ApiError(listError.message, 404);
            } else {
                throw listError;
            }
        }
        if (e && ((types && !types.includes(e.type)) || (accepts && !accepts(e)))) throw new Error(cannotOpenAs(e.path, typeLabel));

        let granted = { ...NO_PERMISSIONS };
        try {
            const root = (await ds.info())[0];
            granted = permissionsOf(root);
            // The header's breadcrumb names the dataset from it, as on the dataset page
            if (!unmounted) {
                session.setRootEntry(root);
                sessionRoot = root;
            }
            if (atRoot) e = { path, type: ddb.entry.type.DIRECTORY, label: (root && ddb.utils.entryLabel(root)) || String(slug) };
        } catch (permError) {
            if (atRoot) throw permError;
            console.warn('Could not load dataset permissions:', permError);
        }
        permissions.value = granted;
        dataset.value = ds;
        entry.value = e;

        // A viewer left while its file loads writes neither the selection nor the title: the next page has its own
        if (e && !unmounted) {
            session.setSelectedFiles(atRoot ? [] : [{ path: ddbURI.value }]);
            if (title !== null) setTitle(`${e.label ?? ddb.pathutils.basename(e.path)} - ${title}`);
        }
        return true;
    }

    const entryLoaded = load().catch(e => {
        loadError.value = e;
        error.value = e.message;
        return false;
    }).finally(() => { loading.value = false; });

    return { entry, dataset, ddbURI, permissions, loading, error, loadError, entryLoaded };
}
