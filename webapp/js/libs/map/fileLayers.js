/**
 * The dataset map's file layers: georasters, the footprint of a clicked photo, the georeferenced Gaussian splats,
 * invisible raster extents (so rasters can be clicked), the flight path, the flight tracks of the videos, the shot /
 * panorama markers and the start and finish flags. Vector files are separate layers (createVectorFileLayer) because
 * they load asynchronously.
 *
 *   const fl = new FileLayers();
 *   new Map({ layers: [basemap, ...fl.layers, measureLayer] });
 *   const vectorFiles = fl.build(files, { standalone, shotStyle: 'shot' });
 */
import { Vector as VectorLayer, Group as LayerGroup } from 'ol/layer';
import { Vector as VectorSource, Cluster } from 'ol/source';
import { createEmpty as createEmptyExtent, extend as extendExtent } from 'ol/extent';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import LineString from 'ol/geom/LineString';
import Polygon, { fromExtent } from 'ol/geom/Polygon';
import { coordAll } from '@turf/meta';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import bbox from '@turf/bbox';
import ddb from 'ddb';
import { EPSG } from '@/libs/constants';
import { bboxExtent } from '@/libs/map/mapUtils';
import { createFileLayerStyles } from '@/libs/map/fileLayerStyles';
import { orderFlightPath } from '@/libs/map/flightPath';
import { createRasterTileLayer, rasterFootprint } from '@/libs/map/rasterLayers';
import { SplatFootprints } from '@/libs/map/splatFootprints';
import { VideoTrackLines } from '@/libs/map/videoTrackLines';
import { videoTrackUrl } from '@/libs/map/videoTrackStore';
import { drawnByMap } from '@/libs/map/measurementOwner';
import { isPhotoRaster } from '@/libs/entryTypes';
import { isCadDrawing } from '@/libs/cadCrs';
import { hasWhatItsBuildMakes } from '@/libs/build/entryBuild';
import { createCadStyler } from '@/libs/map/cadMapStyle';
import { createMvtVectorStyles, createMvtStyleFunction, createMvtVectorLayer, fetchMvtMetadata } from '@/composables/useMvtLayer';

const T = ddb.entry.type;

/** A WGS84 GeoJSON geometry's bounding box in Web Mercator. */
export const mercatorExtent = geom => bboxExtent(bbox(geom));

/** Whether the map draws the entry as a tile layer (a raster, a point cloud, a photo of the single-file map). */
const drawsTiles = entry => !!entry.polygon_geom &&
    (entry.type === T.GEORASTER || entry.type === T.GEOIMAGE || entry.type === T.POINTCLOUD);

/**
 * The files the map draws from what their build makes (the tiles of a raster or a point cloud, a vector file, the flight
 * track of a video), each with its hash and whether its build is complete (for a video, the address of its track). It
 * changes when such a build ends or starts again, not when the build of a file the map draws without it, or does not draw
 * (a model), does: the layers of those files only are made again (FileLayers.build), the others and the view stay.
 * @param {any[]} files  the items of the map
 * @returns {string}
 */
export function drawnBuildsKey(files) {
    const made = entry => (entry.type === T.GEOVIDEO ? videoTrackUrl(entry) : hasWhatItsBuildMakes(entry) ? 'built' : '');
    return files.filter(f => f.entry && (drawsTiles(f.entry) || f.entry.type === T.GEOVIDEO || (f.entry.type === T.VECTOR && drawnByMap(f))))
        .map(f => `${f.path}\t${f.entry.hash || ''}\t${made(f.entry)}`)
        .join('\n');
}

export class FileLayers {
    /**
     * @param {{ waitsForStyle?: (entry: any) => boolean }} [options]  `waitsForStyle`: the rasters whose tiles wait for a
     *   style the map reads first (the default bands of a raster, rasterDefaultBands): their layers are built held, with no
     *   source, so they ask for no tile before it is known; the map gives them their source (releaseRasterTiles)
     */
    constructor({ waitsForStyle = () => false } = {}) {
        this.waitsForStyle = waitsForStyle;
        this.styles = createFileLayerStyles();
        this.rasters = new LayerGroup();
        // Raster layers by file and content, reused by the next build so their tiles stay loaded: { olLayer, built }, built
        // whether the build of the file was complete when it was listed last
        this.rasterCache = new Map();
        // The raster files in file order: { file, olLayer }, olLayer null for a placeholder file
        // (a layer a saved view keeps but the map cannot draw: missing, or not built)
        this.rasterSlots = [];
        this.footprints = new LayerGroup();
        // Georeferenced splats: a point, the footprint of the build once the map has read it
        this.splats = new SplatFootprints();
        this.extentFeatures = new VectorSource();
        this.extentLayer = new VectorLayer({ source: this.extentFeatures, style: this.styles.invisible });
        this.shotFeatures = new VectorSource();
        this.shotLayer = new VectorLayer({
            source: new Cluster({ distance: 0.0001, source: this.shotFeatures }),
            style: this.styles.forCluster
        });
        this.pathFeatures = new VectorSource();
        this.pathLayer = new VectorLayer({ source: this.pathFeatures });
        this.flagFeatures = new VectorSource();
        this.flagLayer = new VectorLayer({ source: this.flagFeatures });
        // Where the videos flew, read as the map comes to them
        this.videoTracks = new VideoTrackLines(this.styles);
    }

    /** The layers in map order, bottom first. */
    get layers() {
        return [this.rasters, this.footprints, this.splats.layer, this.extentLayer,
            new LayerGroup({ layers: [this.pathLayer, this.videoTracks.layer, this.shotLayer, this.flagLayer, this.videoTracks.flagLayer] })];
    }

    /**
     * Rebuilds the layers for the explorer items on show. Photos with a footprint are drawn
     * as rasters on the single-file map (`standalone`), as camera markers elsewhere. A raster
     * that was on show already keeps its layer: adding, removing or reordering files loads the
     * tiles of the new files only.
     * @param {any[]} files  items with `path` and `entry`; one with a `placeholder` and no entry
     *                       holds a raster slot that draws nothing
     * @param {{ standalone?: boolean, shotStyle: string }} options
     * @returns {any[]} the vector files to load: the ones the map draws (drawnByMap), so no measurements file and no
     *                  drawing without geolocation
     */
    build(files, { standalone = false, shotStyle }) {
        [this.shotFeatures, this.extentFeatures, this.pathFeatures, this.flagFeatures].forEach(s => s.clear());

        const shots = [];
        const stops = [];
        const vectorFiles = [];
        const slots = [];
        const rasterCache = new Map();
        for (const f of files) {
            if (f.placeholder && !f.entry) {
                slots.push({ file: f, olLayer: null });
                continue;
            }
            if (!f.entry) continue;
            const type = f.entry.type;
            const imageAsRaster = standalone && isPhotoRaster(f.entry);
            if ((type === T.GEOIMAGE && !imageAsRaster) || type === T.GEOVIDEO || type === T.GEOPANORAMA) {
                const lonLat = pointLonLat(f.entry.point_geom);
                if (!lonLat) continue;
                const feat = new Feature(new Point(lonLat));
                feat.getGeometry().transform(EPSG.WGS84, EPSG.WEB_MERCATOR);
                feat.style = type === T.GEOPANORAMA ? 'pano' : shotStyle;
                feat.file = f;
                shots.push(feat);
                const props = f.entry.properties || {};
                // Only photos are stops of the flight path: a video has a line of its own
                if (type === T.GEOIMAGE && props.captureTime) {
                    stops.push({ coords: lonLat, captureTime: props.captureTime, flightSpeed: props.flightSpeed, feature: feat });
                }
            } else if (drawsTiles(f.entry)) {
                const extent = mercatorExtent(f.entry.polygon_geom);
                const key = `${f.path}\n${f.entry.hash || ''}`;
                // A file listed twice would put one layer twice in the group
                if (rasterCache.has(key)) continue;
                const built = hasWhatItsBuildMakes(f.entry);
                const cached = this.rasterCache.get(key);
                // A file whose build ended is another layer: the tiles asked for before were refused (404), and OpenLayers
                // does not ask again for a tile that failed. A file built again (listed as not built, with the same hash)
                // keeps the layer it has until that build ends
                const olLayer = cached && (cached.built || !built)
                    ? cached.olLayer
                    : createRasterTileLayer(f, extent, { held: this.waitsForStyle(f.entry) });
                // The same file listed again (the explorer re-lists): the layer follows its item
                olLayer.file = f;
                rasterCache.set(key, { olLayer, built });
                slots.push({ file: f, olLayer });
                // The layer's extent: where it draws (a point cloud draws a little past its footprint)
                const extentFeat = new Feature(fromExtent(olLayer.getExtent()));
                extentFeat.file = f;
                this.extentFeatures.addFeature(extentFeat);
            } else if (type === T.VECTOR && drawnByMap(f)) {
                vectorFiles.push(f);
            }
        }
        this.setRasters(slots, rasterCache);
        if (shots.length) this.shotFeatures.addFeatures(shots);
        this.splats.setFiles(files);
        this.videoTracks.setFiles(files);
        this.drawFlightPath(stops);
        return vectorFiles;
    }

    /** Puts the slots' layers in the raster group, in order, touching it only when they changed. */
    setRasters(slots, rasterCache) {
        this.rasterSlots = slots;
        this.rasterCache = rasterCache;
        const wanted = slots.map(s => s.olLayer).filter(Boolean);
        const layers = this.rasters.getLayers();
        const current = layers.getArray();
        if (current.length === wanted.length && current.every((l, i) => l === wanted[i])) return;
        layers.clear();
        layers.extend(wanted);
    }

    /** The path through the timed shots, start/finish flags, and each shot's `computedSpeed`. */
    drawFlightPath(stops) {
        if (stops.length < 2) return;
        const { ordered, speeds } = orderFlightPath(stops);
        ordered.forEach((stop, i) => { if (speeds[i] !== null) stop.feature.computedSpeed = speeds[i]; });
        const points = ordered.map(stop => stop.feature.getGeometry().getCoordinates());

        const flag = (coords, style) => {
            const feat = new Feature(new Point(coords));
            feat.setStyle(style);
            this.flagFeatures.addFeature(feat);
        };
        flag(points[0], this.styles.startFlag);
        flag(points[points.length - 1], this.styles.finishFlag);

        const path = new Feature(new LineString(points));
        path.setStyle(this.styles.flightPath);
        this.pathFeatures.addFeature(path);
    }

    /** Photo and video markers as dots ('shot') or camera arrows ('direction'). */
    setShotStyle(style) {
        this.shotFeatures.getFeatures().forEach(feat => {
            const type = feat.file?.entry?.type;
            if (type === T.GEOIMAGE || type === T.GEOVIDEO) feat.style = style;
        });
        this.shotLayer.changed();
    }

    /** Makes the styles again from the colour tokens (the colour scheme changed), and draws with them. */
    restyle() {
        this.styles = createFileLayerStyles();
        this.extentLayer.setStyle(this.styles.invisible);
        this.shotLayer.setStyle(this.styles.forCluster);
        this.pathFeatures.getFeatures().forEach(path => path.setStyle(this.styles.flightPath));
        this.splats.restyle();
        this.videoTracks.restyle(this.styles);
    }

    /** The flight path of the photos and the flight tracks of the videos. */
    setFlightPathVisible(on) {
        this.pathLayer.setVisible(on);
        this.flagLayer.setVisible(on);
        this.videoTracks.setVisible(on);
    }

    /** Draws a clicked photo's footprint raster (one at a time). */
    showFootprint(file) {
        this.clearFootprints();
        const footprint = new Polygon([coordAll(file.entry.polygon_geom)]);
        footprint.transform(EPSG.WGS84, EPSG.WEB_MERCATOR);
        this.footprints.getLayers().push(createRasterTileLayer(file, footprint.getExtent()));
    }

    clearFootprints() {
        this.footprints.getLayers().clear();
    }

    /** Extent of the shots, video tracks, raster footprints and splats (EPSG:3857), empty when there are none. */
    extent() {
        const ext = createEmptyExtent();
        if (this.shotFeatures.getFeatures().length) extendExtent(ext, this.shotFeatures.getExtent());
        if (this.splats.features.size) extendExtent(ext, this.splats.extent());
        extendExtent(ext, this.videoTracks.extent());
        this.rasters.getLayers().forEach(layer => extendExtent(ext, rasterFootprint(layer)));
        return ext;
    }
}

/**
 * A vector file's layer from its precomputed MVT tile pyramid (/mvt/{hash}/{z}/{x}/{y}.pbf).
 * The tiles' metadata gives the deepest zoom (no requests for tiles that do not exist) and
 * the bounds, which stand in for the entry geometry when the indexer left it unset.
 * A CAD drawing is drawn with the colours and texts of its drawing (libs/map/cadMapStyle), every text, overlapping
 * ones too, so its layer does not declutter.
 * @param {{ dataset: any, file: any, color: string, getZoom: () => number }} options
 */
export async function createVectorFileLayer({ dataset, file, color, getZoom }) {
    if (!dataset) throw new Error('Dataset not found for vector file');
    const entry = dataset.Entry(file.entry);
    const { maxZoom, bounds } = await fetchMvtMetadata(entry);
    if (bounds && !file.entry.polygon_geom && !file.entry.point_geom) {
        const [minX, minY, maxX, maxY] = bounds;
        file.entry.polygon_geom = {
            type: 'Polygon',
            coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]]
        };
    }
    const cad = isCadDrawing(file.entry);
    const { layer, source } = createMvtVectorLayer({
        urlTemplate: entry.getMvtUrlTemplate(),
        styleFunction: createMvtStyleFunction({
            styles: createMvtVectorStyles(color),
            getZoom,
            isSelected: () => file.selected,
            cad: cad ? createCadStyler({ metresPerUnit: file.entry.properties?.vector?.crs?.metresPerUnit, color }) : undefined
        }),
        useMarkRaw: true,
        maxZoom,
        declutter: !cad
    });
    layer.file = file;
    layer.vectorSource = source;
    return layer;
}
