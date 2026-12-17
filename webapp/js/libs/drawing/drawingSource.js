// @ts-check
/**
 * Where the drawing viewer reads a drawing from: a DXF is its own original file, a DWG is the DXF its build made of it
 * (the artifact with the role vector.dxf: no browser library reads DWG).
 */
import { isDwgDrawing } from '@/libs/cadCrs';
import { ArtifactRole, artifactHref, findArtifactIn } from '@/libs/ddb/buildArtifacts';

/**
 * @param {{ downloadUrl: (path: string, options?: { inline?: boolean, version?: string }) => string }} dataset
 * @param {{ path: string, hash?: string, size?: number, artifacts?: import('@/libs/ddb/buildArtifacts').BuildArtifact[] }} entry
 * @returns {{ url: string, byteLength: number | null }}
 *   `byteLength` is the size of the file to download when the entry says it (a DXF), null when only the server can say (the
 *   DXF of a DWG)
 */
export function drawingSourceOf(dataset, entry) {
    if (isDwgDrawing(entry)) {
        const artifact = findArtifactIn(entry, ArtifactRole.VECTOR_DXF);
        if (!artifact) throw new Error('the DXF made from this drawing is not available');
        return { url: artifactHref(artifact), byteLength: null };
    }
    return {
        // The hash makes the address of a drawing replaced under the same name another one: the browser may keep a download
        url: dataset.downloadUrl(entry.path, { inline: true, version: entry.hash }),
        byteLength: typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : null
    };
}
