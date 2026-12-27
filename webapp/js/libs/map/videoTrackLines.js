// @ts-check
/**
 * The flight tracks of the videos on the dataset map: a line in the style of the flight path, broken where positions are
 * missing, and a start flag. A video keeps its marker at its point; this adds where it flew.
 *
 * The tracks are read lazily: of the selected videos, of the video in the player and of the videos whose start is in the
 * view. A line that was drawn stays when the map draws its files again.
 *
 *   const lines = new VideoTrackLines(styles);
 *   lines.setFiles(files);                          // when the files on show change
 *   await lines.loadInView(extent, dataset);        // when the map moves or the selection changes
 */
import { Vector as VectorLayer } from 'ol/layer';
import { Vector as VectorSource } from 'ol/source';
import { containsCoordinate, createEmpty as createEmptyExtent, extend as extendExtent } from 'ol/extent';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import MultiLineString from 'ol/geom/MultiLineString';
import { fromLonLat } from 'ol/proj';
import ddb from 'ddb';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import { forgetVideoTrack, readVideoTrack, videoTrackUrl } from '@/libs/map/videoTrackStore';

/** How near (px) the pointer has to be to a line to be on it: a line is thinner than a marker. */
const HIT_TOLERANCE_PX = 5;

/**
 * @typedef {object} DrawnTrack
 * @property {string} url  the artifact it was read from
 * @property {Feature[]} features  the line and the flag; none for a track of one position
 */

export class VideoTrackLines {
    /** @param {Record<string, any>} styles  createFileLayerStyles */
    constructor(styles) {
        this.source = new VectorSource();
        this.layer = new VectorLayer({ source: this.source });
        this.flagSource = new VectorSource();
        this.flagLayer = new VectorLayer({ source: this.flagSource });
        this.styles = styles;
        /** The videos on show, by the path of their explorer item. @type {Map<string, any>} */
        this.videos = new Map();
        /** @type {Map<string, DrawnTrack>} */
        this.drawn = new Map();
    }

    /** Draws with these styles (the colour scheme changed). @param {Record<string, any>} styles */
    restyle(styles) {
        this.styles = styles;
        this.source.getFeatures().forEach(line => line.setStyle(styles.flightPath));
        this.flagSource.getFeatures().forEach(flag => flag.setStyle(styles.startFlag));
    }

    /** @param {boolean} on */
    setVisible(on) {
        this.layer.setVisible(on);
        this.flagLayer.setVisible(on);
    }

    /**
     * Shows these files: the lines of the videos among them stay, with their new item; the others go.
     * @param {any[]} files
     */
    setFiles(files) {
        this.videos = new Map(files.filter(f => f.entry?.type === ddb.entry.type.GEOVIDEO).map(f => [f.path, f]));
        for (const [path, drawn] of this.drawn) {
            const file = this.videos.get(path);
            const url = file ? videoTrackUrl(file.entry) : '';
            if (file && url === drawn.url) {
                drawn.features.forEach(feature => { /** @type {any} */ (feature).file = file; });
                continue;
            }
            // Built again: the track of the next build is read anew
            if (file && !url) forgetVideoTrack(drawn.url);
            this.remove(path);
        }
    }

    /** @param {string} path */
    remove(path) {
        for (const feature of this.drawn.get(path)?.features ?? []) {
            const source = feature.getGeometry()?.getType() === 'Point' ? this.flagSource : this.source;
            source.removeFeature(feature);
        }
        this.drawn.delete(path);
    }

    /**
     * Reads and draws the tracks of the videos that are selected, start in view or are `openPath`.
     * Resolves when every read started by the call is done.
     * @param {number[]} extent  the view, in Web Mercator
     * @param {{ Entry: (entry: any) => any } | null | undefined} dataset
     * @param {string | null} [openPath]  the video in the player
     */
    async loadInView(extent, dataset, openPath = null) {
        if (!dataset) return;
        const loads = [];
        for (const [path, file] of this.videos) {
            const start = pointLonLat(file.entry.point_geom);
            if (file.selected || path === openPath || (start && containsCoordinate(extent, fromLonLat(start)))) {
                loads.push(this.load(path, file, dataset));
            }
        }
        await Promise.all(loads);
    }

    /** @param {string} path @param {any} file @param {{ Entry: (entry: any) => any }} dataset */
    async load(path, file, dataset) {
        const url = videoTrackUrl(file.entry);
        if (!url || this.drawn.has(path)) return;
        const track = await readVideoTrack(dataset, file.entry);
        // The files on show changed while it was read, or another call drew it
        const now = this.videos.get(path);
        if (!track || !now || videoTrackUrl(now.entry) !== url || this.drawn.has(path)) return;
        this.draw(path, url, now, track);
    }

    /** @param {string} path @param {string} url @param {any} file @param {import('@/libs/map/videoTrack').VideoTrack} track */
    draw(path, url, file, track) {
        const points = track.positions.map(p => fromLonLat(p));
        const parts = track.segments.filter(([first, last]) => last > first).map(([first, last]) => points.slice(first, last + 1));
        /** @type {Feature[]} */
        const features = [];
        /** @param {Feature} feature @param {any} style @param {VectorSource} source */
        const add = (feature, style, source) => {
            feature.setStyle(style);
            Object.assign(feature, { file, track });
            source.addFeature(feature);
            features.push(feature);
        };
        // A track of one position is the marker the video has
        if (track.positions.length > 1) {
            if (parts.length) add(new Feature(new MultiLineString(parts)), this.styles.flightPath, this.source);
            add(new Feature(new Point(points[0])), this.styles.startFlag, this.flagSource);
        }
        this.drawn.set(path, { url, features });
    }

    /**
     * The line at a pixel of the map, that of `openPath` when it is one of them.
     * @param {import('ol/Map').default} map
     * @param {number[]} pixel
     * @param {string | null} [openPath]
     * @returns {(Feature & { file: any, track: import('@/libs/map/videoTrack').VideoTrack }) | null}
     */
    hitAt(map, pixel, openPath = null) {
        /** @type {any} */
        let hit = null;
        map.forEachFeatureAtPixel(pixel, /** @param {any} feature */ feature => {
            const open = feature.file.path === openPath;
            if (!hit || open) hit = feature;
            return open;
        }, { layerFilter: layer => layer === this.layer, hitTolerance: HIT_TOLERANCE_PX });
        return hit;
    }

    /**
     * Where a video flew (EPSG:3857), empty while its line is not drawn.
     * @param {string} path
     * @returns {number[]}
     */
    extentOf(path) {
        const extent = createEmptyExtent();
        for (const feature of this.drawn.get(path)?.features ?? []) extendExtent(extent, feature.getGeometry()?.getExtent() ?? createEmptyExtent());
        return extent;
    }

    /** The extent of the lines on show (EPSG:3857), empty when none is. */
    extent() {
        return this.layer.getVisible() && this.source.getFeatures().length ? this.source.getExtent() : createEmptyExtent();
    }
}
