// @ts-check
/**
 * What Spark keeps in static fields for the life of the page: the empty textures of its splat sources, the quads and
 * the materials it draws with. All of them are shared by every renderer that ever ran Spark, and three.js gives each
 * resource a dispose listener per renderer that used it, which holds that renderer, its WebGL context and its canvas:
 * a viewer that is closed stays reachable through any of them. Disposing a resource makes every renderer let go of its
 * copy and its listener; the next viewer uploads it again.
 */

/** Whether `value` is something that holds a GPU copy and is released with dispose(): a texture, a geometry, a material. */
const isGpuResource = value => !!value && typeof value === 'object' && typeof value.dispose === 'function'
    && (value.isTexture || value.isBufferGeometry || value.isMaterial);

/** A three.js FullScreenQuad: a mesh-like helper that renders with its `material` and disposes the shared quad geometry. */
const isFullScreenQuad = value => !!value && typeof value === 'object' && typeof value.render === 'function'
    && typeof value.dispose === 'function' && 'material' in value;

/**
 * Disposes every texture, geometry, material and full-screen quad that a class exported by Spark holds in a static
 * field. A static that is not one of those is left alone.
 * @param {Record<string, any>} Spark  the Spark module
 */
export function releaseSparkStatics(Spark) {
    for (const exported of Object.values(Spark ?? {})) {
        if (typeof exported !== 'function') continue;
        for (const held of Object.values(exported)) {
            if (isFullScreenQuad(held)) {
                held.material?.dispose?.();
                held.dispose();
            } else if (isGpuResource(held)) {
                held.dispose();
            }
        }
    }
}
