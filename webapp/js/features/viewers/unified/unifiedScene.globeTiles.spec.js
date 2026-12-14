/**
 * The globe goes to the tiles of a close view at once. Giro3D's own rule for a globe splits a tile of the first
 * five levels only once its images are loaded, so a close view first downloaded five levels of the whole Earth, one
 * after the other. The globe and the rules are the real ones of Giro3D.
 */
import { describe, it, expect, vi } from 'vitest';
import { UnifiedScene } from './unifiedScene';

// What Giro3D's modules touch as they load: the onmessage of its web workers, whose code they include, and a 2D
// canvas (jsdom has none)
vi.hoisted(() => {
    globalThis.onmessage = null;
    globalThis.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {} });
});
const { default: Globe, defaultGlobeSubdivisionStrategy } = await import('@giro3d/giro3d/entities/Globe.js');
const { loadGiro3dLibs } = await import('./giro3dLibs');

vi.mock('@/libs/colorScheme', () => ({ tokenHex: () => 0x101010 }));

const LEVELS = [0, 1, 2, 3, 4, 5, 6];

/** For each level, whether `globe` splits a tile whose basemap images have not come */
function splitsBeforeItsImages(globe) {
    const osm = { isColorLayer: true, visible: true, isLoaded: () => false };
    return LEVELS.map(lod => globe._subdivisionStrategy({ id: lod, lod }, { entity: globe, layers: [osm] }));
}

describe('the tiles of the globe', () => {
    it('are split without waiting for the images of the levels above', async () => {
        const libs = await loadGiro3dLibs();
        const scene = new UnifiedScene(libs, null, { settings: {}, view: { layers: [] }, notify: { info() {} } });
        scene.createInstance = () => ({ view: { camera: new libs.THREE.PerspectiveCamera() } });
        scene.addLights = scene.attachControls = () => {};
        scene.setupGlobe();

        expect(scene.globe).toBeInstanceOf(Globe);
        expect(splitsBeforeItsImages(scene.globe)).toEqual(LEVELS.map(() => true));
    });

    // When this fails the library no longer waits, and the scene needs no rule of its own
    it('wait for them with the own rule of Giro3D', () => {
        const globe = new Globe({});
        expect(globe._subdivisionStrategy).toBe(defaultGlobeSubdivisionStrategy);
        expect(splitsBeforeItsImages(globe).slice(0, 5)).toEqual([false, false, false, false, false]);
    });
});
