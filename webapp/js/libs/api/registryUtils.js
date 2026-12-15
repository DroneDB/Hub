import reg from '@/libs/api/sharedRegistry';
import { suggestSlug } from '@/libs/slug';
import { displayNameLimits } from '@/libs/nameRules';

// Change both slug and set meta name
export async function renameDataset(orgSlug, dsSlug, name) {
    const ds = reg.Organization(orgSlug).Dataset(dsSlug);

    // The Registry's limit of a name (published)
    const max = displayNameLimits().max;
    if (name.length > max) name = name.slice(0, max);

    // A name with no Latin letter or digit makes no slug: the dataset keeps its own and only the name changes
    const slug = suggestSlug(name) || dsSlug;

    // The slug first: a slug that is taken or refused changes nothing (the name stays as it was)
    const renamed = slug === dsSlug ? null : await ds.rename(slug);
    const newSlug = renamed?.slug || slug;
    await reg.Organization(orgSlug).Dataset(newSlug).metaSet("name", name);
    return renamed || { slug: newSlug };
};

export function datasetName(ds) {
    return ds.properties.meta?.name?.data || ds.slug;
}

/**
 * The name of a dataset as its page shows it, else its slug (when it has no name, or cannot be read).
 * @param {any} dataset  the ddb Dataset
 * @returns {Promise<string>}
 */
export async function readDatasetName(dataset) {
    try {
        const [root] = await dataset.info();
        const name = root?.properties?.meta?.name?.data;
        if (typeof name === 'string' && name.trim()) return name.trim();
    } catch (e) {
        console.warn('Cannot read the name of the dataset:', e);
    }
    return String(dataset?.ds ?? '');
}
