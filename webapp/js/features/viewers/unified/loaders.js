/**
 * What the 3D viewer can show, one loader per entry type:
 * a new format adds an entry to LOADERS. Each loader builds the scene it needs (flat or
 * globe), adds its data and frames it. Rasters, vectors and models are placed in Web
 * Mercator (the server serves them so); point clouds in their own CRS, for precision.
 *
 * The loader also picks the navigation of the scene it builds, once: a geo
 * scene (a georeferenced orthophoto, DEM, vector, point cloud, 3D model or 3D Tiles set) gets the
 * constrained orbit, every other one the free trackball.
 */
import ddb from 'ddb';
import { isLocalVector } from '@/libs/openItemDefaults';
import { ANALYSIS_COLOR } from '@/libs/map/mapUtils';
import { EPSG } from '@/libs/constants';
import { capVectorTileZoom, isFiniteBox, vectorStyle } from './sceneUtils';
import { fetchMvtMetadata } from '@/composables/useMvtLayer';
import { appliedPixelRatio } from '@/libs/pixelRatio';
import { tokenHex } from '@/libs/colorScheme';
import { readableTextOnChannels } from '@/libs/readableText';
import { STYLE_FIELD, parseOgrStyle, sceneStyleOf } from '@/libs/map/cadStyle';
import { deviceMemoryGb, isMobile, pointBudgetFor } from '@/libs/responsive';
import { ArtifactRole } from '@/libs/ddb/buildArtifacts';
import { opensOnGlobe } from './globePlacement';
import { composeBlocksTileset } from './modelSet';
import { readModelSet, OPEN_MODEL_SET } from '@/libs/modelSet';
import { listenWithCurrentLoadEvents } from './tilesLoadEvents';
import { readDefaultBands } from '@/libs/map/rasterDefaultBands';
import { withDefaultBands } from '@/libs/map/rgbBands';

// Screen-space error target (px) of DroneDB-built model tiles. Obj2Tiles >= 1.8 writes a
// geometricError from the mesh edge length: at 6 close-ups match the finest LOD while the
// overview downloads ~60% less (at 4 a 168-material model never settles, at 8 close-ups lose
// detail). Older tilesets carry inflated errors and still load their finest LOD here.
const MODEL_TILES_ERROR_TARGET = 6;

// How long the loading indicator waits for the first frame of a 3D Tiles archive:
// framed to fit the view its root tile is in the frustum at once, so a longer wait means the tiles
// are slow; the viewer opens, they go on streaming, and what needs them runs when they come
const TILES3D_FIRST_RENDER_MS = 5000;

// How long the loading indicator waits for the first geometry of a model: longer than for a
// tileset, as a model of many materials is slow to show its first tiles
const MODEL_FIRST_RENDER_MS = 20000;

/** The name of what is shown: the dataset root has no name in its path and brings its own (useViewerEntry) */
const name = entry => entry.label ?? ddb.pathutils.basename(entry.path);

/** A tileset streamed coarse-to-fine: the coarse tiles stay up while finer ones load (no holes). */
async function addTileset(scene, url, errorTarget) {
    const tileset = new scene.libs.Tiles3D({
        url, errorTarget, ktx2DecoderPath: '/wasm/basis/', dracoDecoderPath: '/wasm/draco/'
    });
    // The renderer's default, set because its docs say otherwise and this viewer once disabled it
    tileset.tiles.loadAncestors = true;
    // Giro3D listens for the first content with the renderer's deprecated event, which logs a warning
    listenWithCurrentLoadEvents(tileset.tiles);
    scene.shadeUntexturedTiles(tileset);
    await scene.instance.add(tileset);
    scene.configureTilesetStreaming(tileset);
    return tileset;
}

/**
 * The tile address template of a georaster, drawn as the map draws it with no style chosen: with its default bands
 * (a merged multispectral raster whose bands are Blue, Green, Red, ... shows its red, green and blue bands, not its first
 * three), the plain tiles for a raster with no default bands. A plain colour image is not read for them
 * (readDefaultBands), and a failed read draws the plain tiles.
 * @param {any} dataset @param {any} entry
 * @returns {Promise<string>}
 */
export async function georasterTileUrl(dataset, entry) {
    const style = withDefaultBands(null, await readDefaultBands(dataset, entry.path, entry));
    return style
        ? dataset.tileExUrl(entry.path, '{z}', '{x}', '{y}', style)
        : dataset.tileUrl(entry.path, '{z}', '{x}', '{y}', { hash: entry.hash });
}

async function loadGeoraster(scene, entry, dataset) {
    scene.view.loadingText = 'Loading orthophoto...';
    const data = scene.computeExtent(entry);
    if (!data) throw new Error('This georaster has no geographic footprint');
    const url = await georasterTileUrl(dataset, entry);
    scene.setupInstance(scene.libs.CoordinateSystem.epsg3857, { nav: 'constrained' });
    scene.addBasemap(data.extent);
    const { ColorLayer, TiledImageSource, XYZ } = scene.libs;
    const layer = new ColorLayer({
        name: entry.path,
        extent: data.extent,
        source: new TiledImageSource({ source: new XYZ({ url, projection: EPSG.WEB_MERCATOR, minZoom: 14, maxZoom: 22 }) })
    });
    scene.addMapData(layer);
    scene.registerLayer(name(entry), 'fa-solid fa-image', () => layer.visible, v => { layer.visible = v; });
    scene.frameExtent(data);
}

async function loadVector(scene, entry, dataset) {
    if (isLocalVector(entry)) return loadLocalVector(scene, entry, dataset);
    scene.view.loadingText = 'Loading vector data...';
    const data = scene.computeExtent(entry);
    if (!data) throw new Error('This vector layer has no geographic footprint');
    scene.setupInstance(scene.libs.CoordinateSystem.epsg3857, { nav: 'constrained' });
    scene.addBasemap(data.extent);
    const { ColorLayer, VectorTileSource, olStyle, createXYZ } = scene.libs;
    const tiles = dataset.Entry(entry);
    const { maxZoom } = await fetchMvtMetadata(tiles);
    const source = new VectorTileSource({ url: tiles.getMvtUrlTemplate(), style: vectorStyle(olStyle) });
    capVectorTileZoom(source.source, maxZoom, createXYZ);
    const layer = new ColorLayer({ name: entry.path, extent: data.extent, source });
    scene.addMapData(layer);
    scene.registerLayer(name(entry), 'fa-solid fa-bezier-curve', () => layer.visible, v => { layer.visible = v; });
    scene.frameExtent(data);
}

// The line width and the point size (CSS px) of the entities of a local drawing
const DRAWING_LINE_WIDTH = 2;
const DRAWING_POINT_PX = 8;

/**
 * The lowest and highest Z of the vertices of some features, or null when none has a Z.
 * @param {Array<{ getGeometry: () => any }>} features  OpenLayers features
 * @returns {{ min: number, max: number } | null}
 */
export function zRangeOf(features) {
    let min = Infinity;
    let max = -Infinity;
    const visit = geometry => {
        if (!geometry) return;
        if (geometry.getType() === 'GeometryCollection') {
            geometry.getGeometries().forEach(visit);
            return;
        }
        // XYZ and XYZM carry a Z; XYM has the same stride and does not
        const layout = geometry.getLayout();
        if (layout !== 'XYZ' && layout !== 'XYZM') return;
        const flat = geometry.getFlatCoordinates();
        const stride = geometry.getStride();
        for (let i = 2; i < flat.length; i += stride) {
            if (flat[i] < min) min = flat[i];
            if (flat[i] > max) max = flat[i];
        }
    };
    for (const feature of features) visit(feature.getGeometry());
    return min <= max ? { min, max } : null;
}

/**
 * The style of each entity of a local drawing: its own pen and brush colours from the style string the build keeps
 * in the entity (libs/map/cadStyle), the scene's before this had one for an entity without it. Pure white and pure
 * black, which a drawing uses for "the colour that reads on its background", take the colour that reads on the
 * background of the scene. A style is made once per string.
 */
function drawingStyle(base) {
    const background = tokenHex('--ddb-viewer-bg');
    const foreground = readableTextOnChannels([(background >> 16) & 255, (background >> 8) & 255, background & 255]);
    const scene = { foreground, base };
    const made = new Map();
    return feature => {
        const text = feature.get(STYLE_FIELD);
        const style = parseOgrStyle(text);
        if (!style) return base;
        if (!made.has(text)) made.set(text, sceneStyleOf(style, scene));
        return made.get(text);
    };
}

/**
 * A CAD drawing without a coordinate system: its features in drawing coordinates,
 * from OGC API Features over every layer of the built GeoPackage, in a local scene without
 * a basemap. A drawing in 3D (`vector.is3d`) is drawn at the heights of its vertices and framed
 * with them; any other is flat.
 */
async function loadLocalVector(scene, entry, dataset) {
    scene.view.loadingText = 'Loading drawing...';
    const { FeatureCollection, OlVectorSource, OlGeoJSON, Extent, CoordinateSystem, THREE } = scene.libs;
    const vector = (entry.properties && entry.properties.vector) || {};
    const layerNames = (vector.layers || []).map(l => l.name).filter(Boolean);
    // GDAL's single DXF layer
    if (!layerNames.length) layerNames.push('entities');

    const format = new OlGeoJSON();
    const pageSize = 1000;
    const features = [];
    for (const layerName of layerNames) {
        for (let offset = 0; ; offset += pageSize) {
            const page = format.readFeatures(await dataset.getFeatures(`${entry.path}:${layerName}`, { limit: pageSize, offset }));
            features.push(...page);
            scene.view.loadingText = `Loading drawing... ${features.length} features`;
            if (page.length < pageSize) break;
        }
    }
    if (!features.length) throw new Error(`The drawing '${name(entry)}' has no features to display.`);

    const source = new OlVectorSource({ features });
    const [minX, minY, maxX, maxY] = source.getExtent();
    const pad = Math.max(maxX - minX, maxY - minY, 1) * 0.01;
    const crs = CoordinateSystem.unknown;
    const heights = vector.is3d === true ? zRangeOf(features) : null;
    scene.view.isLocalDrawing = true;
    scene.view.localUnits = vector.units || '';
    scene.setupInstance(crs, { nav: 'free' });
    const collection = new FeatureCollection({
        source,
        extent: new Extent(crs, minX - pad, maxX + pad, minY - pad, maxY + pad),
        minLevel: 0,
        maxLevel: 0,
        ignoreZ: !heights,
        style: drawingStyle({
            stroke: { color: ANALYSIS_COLOR, lineWidth: DRAWING_LINE_WIDTH },
            fill: { color: ANALYSIS_COLOR, opacity: 0.25 },
            // 8 CSS px: Giro3D sizes the points in the pixels of the drawing buffer
            point: { color: '#ffeb3b', pointSize: DRAWING_POINT_PX * appliedPixelRatio() }
        })
    });
    await scene.instance.add(collection);
    scene.registerLayer(name(entry), 'fa-solid fa-compass-drafting', () => collection.visible, v => { collection.visible = v; });
    scene.frameBox(new THREE.Box3(
        new THREE.Vector3(minX, minY, heights ? heights.min : 0),
        new THREE.Vector3(maxX, maxY, heights ? heights.max : 0)
    ));
}

/**
 * Waits for the first frame of a tileset, then runs `settle` with the geometry drawn: now, or (past
 * the wait of the loading indicator) on its first frame. The progress row shows the tiles that
 * arrived while the scene waits.
 */
async function settleWhenDrawn(scene, tileset, waitMs, settle) {
    const hasGeometry = () => tileset.tiles.group.children.length > 0;
    const rendered = await scene.waitForFirstRender(hasGeometry, waitMs, () => tileset.progress);
    if (rendered) settle();
    else scene.afterFirstRender(hasGeometry, settle);
}

/**
 * A tileset on the globe, framed from the south-east above the ground. Grounding measures the
 * streamed geometry, so it waits for it; the re-frame yields to the user.
 */
async function showOnGlobe(scene, tileset, box, waitMs) {
    let placed = box;
    scene.frameGlobe(tileset, placed);
    // After the framing: the basemap downloads what the camera sees
    scene.addGlobeBasemap();
    await settleWhenDrawn(scene, tileset, waitMs, () => {
        placed = scene.groundGlobeTileset(tileset, placed);
        if (!scene.userInteracted) scene.frameGlobe(tileset, placed);
    });
}

/**
 * A model's 3D Tiles: on the globe at its position when they place it on the Earth, else in a flat
 * local scene. The root of the tileset is read first (the scene is built once, for the right frame).
 */
async function loadModel(scene, entry, dataset) {
    scene.view.loadingText = 'Loading 3D model...';
    const tiles = dataset.Entry(entry);
    const url = tiles.get3DTiles();
    if (!url) throw new Error(`The 3D model '${name(entry)}' is not available in the 3D viewer.\n\nThe OGC 3D Tiles output has not been produced for this model yet.`);
    const onGlobe = await opensOnGlobe(scene.libs, entry, async () => {
        const tileset = await tiles.readArtifactJson(ArtifactRole.MODEL_3DTILES);
        return tileset && tileset.root && tileset.root.transform;
    });
    if (onGlobe) scene.setupGlobe({ nav: 'constrained' });
    else scene.setupInstance(scene.libs.CoordinateSystem.epsg3857, { nav: 'free' });
    return showModelTiles(scene, url, onGlobe, name(entry), 'fa-solid fa-cube');
}

/**
 * The 3D Tiles of a model (or of the blocks of one) in the scene set up for them: on the globe, or upright in a flat
 * local scene.
 * @param {any} scene @param {string} url @param {boolean} onGlobe
 * @param {string} label  the name of the model, in its layer and its errors @param {string} icon
 */
async function showModelTiles(scene, url, onGlobe, label, icon) {
    const tileset = await addTileset(scene, url, MODEL_TILES_ERROR_TARGET);
    // Obj2Tiles can emit an empty tileset (infinite volume): it "loads" and shows nothing
    const placed = tileset.getBoundingBox();
    if (!placed || !isFiniteBox(placed)) throw new Error(`The 3D model '${label}' is not available in the 3D viewer.\n\nIts 3D Tiles output is empty or invalid and needs to be rebuilt.`);
    scene.registerLayer(label, icon, () => tileset.visible, v => { tileset.visible = v; });
    if (onGlobe) return showOnGlobe(scene, tileset, placed, MODEL_FIRST_RENDER_MS);
    // A model with no place on the Earth is shown in its own local frame, not tilted as on the Earth
    const box = scene.localizeTileset(tileset, placed);
    scene.frameBox(box);
    await scene.waitForFirstRender(() => tileset.tiles.group.children.length > 0, MODEL_FIRST_RENDER_MS, () => tileset.progress);
    scene.uprightTileset(tileset, box);
}

/**
 * A model in blocks (libs/modelSet.js): the folder of its metadata.xml, shown as one tileset of the 3D Tiles of its blocks.
 * The blocks whose tiles are not built yet are left out, and the viewer says which.
 */
async function loadModelSet(scene, entry, dataset) {
    scene.view.loadingText = 'Loading the blocks of the 3D model...';
    const set = await readModelSet(dataset, entry.path);
    if (!set) throw new Error(`The ${entry.path ? 'folder' : 'dataset'} '${name(entry)}' holds no 3D model in blocks to show.\n\nIts metadata.xml places fewer than two models. A dataset indexed before DroneDB read these files needs a rescan.`);
    const { blocks } = set;

    const read = await Promise.all(blocks.map(async block => {
        const tiles = dataset.Entry(block);
        const href = tiles.get3DTiles();
        const tileset = href ? await tiles.readArtifactJson(ArtifactRole.MODEL_3DTILES) : null;
        return { block, tileset, url: href ? new URL(href, window.location.href).href : null };
    }));
    const shown = read.filter(r => r.tileset && r.tileset.root);
    const missing = read.filter(r => !shown.includes(r)).map(r => name(r.block));
    if (!shown.length) throw new Error(`The 3D model '${name(entry)}' is not available in the 3D viewer yet.\n\nNone of its ${blocks.length} blocks has its 3D Tiles: they are still being built, or their build failed.`);

    // On the globe when every block is: blocks placed by one metadata.xml are all placed or all local
    const placedOnGlobe = await Promise.all(shown.map(r => opensOnGlobe(scene.libs, r.block, async () => r.tileset.root.transform)));
    const onGlobe = placedOnGlobe.every(Boolean);
    if (onGlobe) scene.setupGlobe({ nav: 'constrained' });
    else scene.setupInstance(scene.libs.CoordinateSystem.epsg3857, { nav: 'free' });

    if (missing.length) {
        scene.notify.info(`${missing.length} of ${blocks.length} blocks are not shown: their 3D Tiles are not built yet (${missing.join(', ')}).`,
            { summary: 'Part of the model', life: 'long' });
    }
    // The tileset of the whole model is read once, when it is added: the tiles of the blocks have addresses of their own
    const url = URL.createObjectURL(new Blob([JSON.stringify(composeBlocksTileset(shown))], { type: 'application/json' }));
    try {
        return await showModelTiles(scene, url, onGlobe, `${name(entry)} (${shown.length} blocks)`, OPEN_MODEL_SET.icon);
    } finally {
        URL.revokeObjectURL(url);
    }
}

/**
 * An uploaded 3D Tiles archive (.3tz, extracted at build time like a model's tiles): on the
 * globe when georeferenced (flagged at index time from the root bounding volume), else flat.
 */
async function loadTiles3D(scene, entry, dataset) {
    scene.view.loadingText = 'Loading 3D Tiles...';
    const url = dataset.Entry(entry).get3DTiles();
    if (!url) throw new Error(`The 3D Tiles '${name(entry)}' are not available in the 3D viewer.\n\nThe OGC 3D Tiles output has not been extracted for this archive yet.`);
    const onGlobe = await opensOnGlobe(scene.libs, entry);
    if (onGlobe) scene.setupGlobe({ nav: 'constrained' });
    else scene.setupInstance(scene.libs.CoordinateSystem.epsg3857, { nav: 'free' });

    const tileset = await addTileset(scene, url, 8);
    const box = tileset.getBoundingBox();
    if (!box || !isFiniteBox(box)) throw new Error(`The 3D Tiles '${name(entry)}' are empty or invalid and cannot be displayed.`);
    scene.registerLayer(name(entry), 'fa-solid fa-cubes', () => tileset.visible, v => { tileset.visible = v; });
    if (onGlobe) return showOnGlobe(scene, tileset, box, TILES3D_FIRST_RENDER_MS);
    scene.frameBox(box);
    await settleWhenDrawn(scene, tileset, TILES3D_FIRST_RENDER_MS, () => scene.uprightTileset(tileset, box));
}

/**
 * A COPC point cloud in its own CRS (from the header). Without a CRS it is shown in local
 * metric coordinates with a badge; with a CRS proj4 can use, it gets a basemap at its ground.
 */
async function loadPointCloud(scene, entry, dataset) {
    scene.view.loadingText = 'Loading point cloud...';
    const { COPCSource, PointCloud, CoordinateSystem } = scene.libs;
    // Read through the Hub's range transport, stopped when the viewer closes (UnifiedScene.rangeGetter)
    const source = new COPCSource({ url: scene.rangeGetter(dataset.Entry(entry).getCopc()) });
    // lifetime: owner (the source goes with the scene)
    source.addEventListener('progress', () => { scene.view.progress = source.progress; });
    await source.initialize();
    const crs = (await source.getMetadata()).crs || CoordinateSystem.epsg3857;
    // On the ground of a map (a basemap, the constrained orbit) only with a CRS proj4 can use; the scene is in its
    // horizontal CRS (the one of a compound CRS: the basemap is drawn in it)
    const sceneCrs = scene.registerCrs(crs);
    const geo = !!sceneCrs && scene.isGeoreferenced(entry);
    scene.view.isLocalPointCloud = crs === CoordinateSystem.unknown;
    scene.setupInstance(sceneCrs ?? crs, { nav: geo ? 'constrained' : 'free' });
    // Lengths in the unit of the cloud's coordinates (feet for a cloud in feet)
    scene.setUnitsFrom(crs.definition);
    if (scene.instance.renderingOptions) scene.instance.renderingOptions.enableEDL = true;

    const entity = new PointCloud({ source });
    // Covering the ground of a large cloud can take tens of millions of points on a large screen
    entity.maxPoints = pointBudgetFor(deviceMemoryGb(), isMobile());
    await scene.instance.add(entity);
    scene.colorizePointCloud(entity);
    // Automatic sizing can collapse to sub-pixel for sparse or wide clouds
    scene.setPointSize(entity, 2);
    scene.registerLayer(name(entry), 'fa-solid fa-braille', () => entity.visible, v => { entity.visible = v; });

    const box = entity.getBoundingBox();
    if (box && geo) {
        const { Extent } = scene.libs;
        scene.addBasemap(new Extent(sceneCrs, box.min.x, box.max.x, box.min.y, box.max.y), box.min.z);
    }
    if (box) scene.frameBox(box);
    await scene.waitForFirstRender(() => entity.displayedPointCount > 0, 30000);
    // Adding the basemap can leave the camera off the cloud: re-frame unless the user moved
    if (box && !scene.userInteracted) scene.frameBox(box);
}

const T = ddb.entry.type;

/** entry type -> loader(scene, entry, dataset) */
export const LOADERS = {
    [T.POINTCLOUD]: loadPointCloud,
    [T.GEORASTER]: loadGeoraster,
    [T.VECTOR]: loadVector,
    [T.MODEL]: loadModel,
    [T.TILES3D]: loadTiles3D,
    [T.DIRECTORY]: loadModelSet
};

/**
 * The entry as the viewer sees it (.3tz indexed as generic by older ddb is 3D Tiles), or an
 * error saying why it cannot be shown.
 */
export function viewableEntry(entry) {
    const viewable = entry.type === T.GENERIC && /\.3tz$/i.test(entry.path || '') ? { ...entry, type: T.TILES3D } : entry;
    if (!LOADERS[viewable.type]) throw new Error(`'${name(entry)}' is not supported in the 3D viewer.`);
    // Point clouds without SRS, models, tilesets and local drawings render in their own coordinates
    if (!ddb.entry.hasGeometry(viewable) && ![T.MODEL, T.TILES3D, T.POINTCLOUD, T.DIRECTORY].includes(viewable.type) && !isLocalVector(viewable)) {
        throw new Error(`'${name(entry)}' has no geographic footprint and cannot be opened in the 3D viewer.`);
    }
    return viewable;
}
