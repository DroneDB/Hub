/**
 * The label of a 3D measure (updateItemLabel) with the real Potree: a point with a name, a category, a severity or a
 * description shows them above it instead of its coordinates, at the screen size of Potree's labels; a point with none
 * of them keeps its coordinates; a label follows a new schema. On a phone an annotation is drawn as a pin or a card too.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { loadPotree } from './potreeLibs.fixtures';
import { updateItemLabel, removeItemLabel, measureAt, itemLabelAt, hideTooltips, updateAnnotationLabel, updateAnnotationTooltip, keepAreaLabelsClear } from './measureLabels';
import { measureLabelFactor } from '@/libs/measureScale';
import { ensureProperties } from '@/libs/map/potreeMeasurementConverter';
import { DEFAULT_SCHEMA } from '@/libs/reports/reportDefaults';

// The sprites draw their text on a canvas: a context that takes everything and draws nothing
const context2d = new Proxy({}, {
    get: (target, key) => (key in target ? target[key] : key === 'measureText' ? () => ({ width: 40 }) : () => {}),
    set: (target, key, value) => { target[key] = value; return true; }
});

let Potree;
beforeAll(() => {
    Potree = loadPotree();
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type === '2d' ? context2d : original.call(this, type, ...args); };
});

/** A viewer with a camera 50 units above the origin and a 1000 x 800 view, and the session's update listeners */
function setup() {
    const THREE = globalThis.THREE;
    const camera = new THREE.PerspectiveCamera(60, 1000 / 800, 0.1, 1000);
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const dom = document.createElement('canvas');
    Object.defineProperty(dom, 'clientWidth', { value: 1000 });
    Object.defineProperty(dom, 'clientHeight', { value: 800 });
    const updates = [];
    const viewer = { scene: { getActiveCamera: () => camera }, renderer: { domElement: dom } };
    const session = {
        track: vi.fn((target, type, fn) => { if (type === 'update') updates.push(fn); }),
        untrack: vi.fn((target, type, fn) => { if (updates.includes(fn)) updates.splice(updates.indexOf(fn), 1); }),
        adopt: el => el
    };
    return { camera, viewer, session, frame: () => updates.forEach(fn => fn()) };
}

function point(props = {}) {
    const measure = new Potree.Measure();
    measure.showCoordinates = true;
    measure.maxMarkers = 1;
    measure.addMarker(new globalThis.THREE.Vector3(0, 0, 0));
    Object.assign(measure, props);
    measure.update();
    return measure;
}

describe('updateItemLabel', () => {
    it('shows the name, the category and severity and the description of a point above it, in place of its coordinates', () => {
        const { viewer, session, frame, camera } = setup();
        const measure = point({ name: 'Crepa', description: 'Crack in the roof' });
        Object.assign(ensureProperties(measure), { category: 'defect', severity: 'high' });

        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        // Potree's update shows the coordinates again at each frame: the label's handler, after it, hides them
        measure.update();
        expect(measure.coordinateLabels[0].visible).toBe(true);
        frame();

        expect(measure._itemLabel.lines.map(line => line.text)).toEqual(['Crepa', 'Defect · High', 'Crack in the roof']);
        expect(measure.coordinateLabels[0].visible).toBe(false);
        // Above the point on the screen, its bottom edge 12 px over it
        const screen = measure._itemLabel.position.clone().project(camera);
        expect(screen.x).toBeCloseTo(0, 5);
        expect(((screen.y * 800) / 2)).toBeCloseTo(12, 3);
        expect(measure._itemLabel.sprite.center.y).toBe(0);
        // The screen size of Potree's labels: 70 / (px per unit at its distance), times the factor of an 800 px view (1)
        const distance = camera.position.distanceTo(measure._itemLabel.position);
        const pxPerUnit = 800 / (2 * Math.tan(Math.PI / 6) * distance);
        expect(measure._itemLabel.scale.x).toBeCloseTo(70 / pxPerUnit, 6);
    });

    it('leaves a point with no name, inspection field or description to its coordinates', () => {
        const { viewer, session, frame } = setup();
        const measure = point({ name: '' });

        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        frame();

        expect(measure._itemLabel).toBeNull();
        expect(measure.coordinateLabels[0].visible).toBe(true);
    });

    it('is drawn again with a new schema, and the old label and its listener go', () => {
        const { viewer, session } = setup();
        const measure = point({ name: '' });
        ensureProperties(measure).severity = 'urgent';

        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        const first = measure._itemLabel;
        expect(first.lines).toEqual([{ text: 'Unknown (urgent)', kind: 'fields' }]);

        const schema = { ...DEFAULT_SCHEMA, severities: [{ id: 'urgent', name: 'Urgent', colour: '#ff0000' }] };
        updateItemLabel(measure, { viewer, session, schema: () => schema });

        expect(measure._itemLabel.lines).toEqual([{ text: 'Urgent', kind: 'fields', colour: '#ff0000' }]);
        expect(measure.children).not.toContain(first);
        expect(session.untrack).toHaveBeenCalledWith(viewer, 'update', expect.any(Function));
    });
});

describe('updateItemLabel of a pinned measure (a phone)', () => {
    it('draws the pin of the item: its reference, ringed in the colour of its severity, where the card would stand', () => {
        const { viewer, session, frame, camera } = setup();
        const measure = point({ name: 'Dead ash: distance to trail', description: 'Fall zone' });
        Object.assign(ensureProperties(measure), { ref: '7', category: 'safety', severity: 'critical' });
        const pinned = vi.fn(() => true);

        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA, pinned });
        frame();

        expect(pinned).toHaveBeenCalledWith(measure);
        const critical = DEFAULT_SCHEMA.severities.find(s => s.id === 'critical').colour;
        expect(measure._itemLabel.pin).toEqual({ text: '7', colour: critical });
        expect(measure._itemLabel.lines).toBeNull();
        // In the place of the card: 12 px over the point, at the screen size of Potree's labels
        const screen = measure._itemLabel.position.clone().project(camera);
        expect(((screen.y * 800) / 2)).toBeCloseTo(12, 3);
        // A small badge: 22 px and its 5 px tail (0.01 of the scene a CSS px), not the card
        expect(measure._itemLabel.sprite.scale.y).toBeCloseTo(0.27, 6);
    });

    it('draws the card of a measure that is not pinned (the open one), as on a larger screen, over the pins', () => {
        const { viewer, session } = setup();
        const measure = point({ name: 'Crepa' });
        ensureProperties(measure).ref = '3';
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA, pinned: () => false });
        expect(measure._itemLabel.lines.map(line => line.text)).toEqual(['Crepa']);
        expect(measure._itemLabel.pin).toBeNull();
        // The open card among pins is drawn over them; a card of a larger screen keeps Potree's order
        expect(measure._itemLabel.sprite.renderOrder).toBe(1);
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        expect(measure._itemLabel.lines.map(line => line.text)).toEqual(['Crepa']);
        expect(measure._itemLabel.sprite.renderOrder).toBe(0);
    });

    it('gives no pin to an item with nothing to show (a point keeps its coordinates)', () => {
        const { viewer, session } = setup();
        const measure = point({ name: '' });
        ensureProperties(measure).ref = '4';
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA, pinned: () => true });
        expect(measure._itemLabel).toBeNull();
    });
});

describe('removeItemLabel', () => {
    it('takes the label, the per-frame handler, the tooltip and the hover listener of a measure away', () => {
        const { viewer, session } = setup();
        const measure = point({ name: 'Crepa', description: 'Crack in the roof' });
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        const { _itemLabel: label, _itemLabelTooltip: tooltip, _labelUpdateHandler: onFrame, _tooltipHoverHandler: onHover } = measure;
        expect(document.body.contains(tooltip)).toBe(true);

        removeItemLabel(measure, { viewer, session });

        expect(measure.children).not.toContain(label);
        expect(document.body.contains(tooltip)).toBe(false);
        expect(session.untrack).toHaveBeenCalledWith(viewer, 'update', onFrame);
        expect(session.untrack).toHaveBeenCalledWith(viewer.renderer.domElement, 'mousemove', onHover);
        expect(measure._itemLabel).toBeNull();
        // A measure with no label is left alone
        expect(() => removeItemLabel(measure, { viewer, session })).not.toThrow();
    });
});

describe('measureAt', () => {
    /** The setup's viewer with these measures, its canvas at the top left of the page, and a pointer at (x, y) CSS px */
    function scene(...measures) {
        const ctx = setup();
        ctx.viewer.scene.measurements = measures;
        ctx.viewer.renderer.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
        const at = (clientX, clientY) => measureAt(ctx.viewer, { clientX, clientY });
        const place = () => { ctx.frame(); measures.forEach(m => m.updateMatrixWorld(true)); };
        return { ...ctx, at, place };
    }
    /** Where a world position is on the screen, in CSS px */
    const onScreen = (camera, position) => {
        const p = position.clone().project(camera);
        return { x: ((p.x + 1) / 2) * 1000, y: ((1 - p.y) / 2) * 800 };
    };

    it('finds a measure by its label, the card a user points at, and not by an empty place', () => {
        const measure = point({ name: 'Pickup truck: height', description: 'Accuracy check' });
        const { viewer, session, camera, at, place } = scene(measure);
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        place();
        // The card stands above the point: its bottom edge 12 px over it, so 8 px further up is inside it
        const label = onScreen(camera, measure._itemLabel.position);
        expect(at(label.x, label.y - 8)).toBe(measure);
        expect(at(label.x + 5, label.y - 8)).toBe(measure);
        expect(at(100, 100)).toBeNull();
    });

    it('finds a measure by one of its marker spheres', () => {
        const measure = point({ name: '' });
        const { at, place } = scene(measure);
        place();
        expect(measure._itemLabel).toBeUndefined();
        expect(at(500, 400)).toBe(measure);
    });

    it('does not find a hidden measure, by its label or its spheres', () => {
        const measure = point({ name: 'Hidden' });
        const { viewer, session, camera, at, place } = scene(measure);
        updateItemLabel(measure, { viewer, session, schema: () => DEFAULT_SCHEMA });
        place();
        measure.visible = false;
        const label = onScreen(camera, measure._itemLabel.position);
        expect(at(label.x, label.y - 8)).toBeNull();
        expect(at(500, 400)).toBeNull();
    });

    // A double click on the length of a distance or on the area of an area opens its properties, as on its markers and
    // its card: those labels are the measure too (they are not the cloud the camera would fly to)
    it('finds a measure by a label of its values that Potree shows, and not by one it hides', () => {
        const lineOf = (points, options) => {
            const measure = new Potree.Measure();
            Object.assign(measure, { name: '' }, options);
            points.forEach(([x, y, z]) => measure.addMarker(new globalThis.THREE.Vector3(x, y, z)));
            measure.update();
            return measure;
        };
        const distance = lineOf([[-20, 0, 0], [20, 0, 0]], { showDistances: true, showArea: false, closed: false });
        const area = lineOf([[-20, 10, 0], [-10, 10, 0], [-10, 20, 0], [-20, 20, 0]], { showDistances: false, showArea: true, closed: true });
        const { camera, at, place } = scene(distance, area);
        for (const label of [...distance.edgeLabels, area.areaLabel]) {
            const scale = 70 / (800 / (2 * Math.tan(Math.PI / 6) * camera.position.distanceTo(label.position)));
            label.scale.set(scale, scale, scale);
        }
        place();
        const length = onScreen(camera, distance.edgeLabels[0].position);
        expect(at(length.x, length.y)).toBe(distance);
        const size = onScreen(camera, area.areaLabel.position);
        expect(at(size.x, size.y)).toBe(area);
        // The lengths of the area's sides are not shown: the middle of its upper side is nobody's
        const side = onScreen(camera, area.edgeLabels[2].position);
        expect(at(side.x, side.y)).toBeNull();
    });

    it('finds the nearer of two measures under the pointer, whichever comes first in the scene', () => {
        const far = point({ name: '' });
        const near = point({ name: '' });
        near.points[0].position.set(0, 0, 10);
        near.spheres[0].position.set(0, 0, 10);
        const { at, place } = scene(far, near);
        place();
        expect(at(500, 400)).toBe(near);
        expect(scene(near, far).at(500, 400)).toBe(near);
    });
});

describe('itemLabelAt', () => {
    it('finds a measure by its pin or its card, and not by its marker spheres or an empty place', () => {
        const ctx = setup();
        const measure = point({ name: 'Pickup truck: height' });
        ensureProperties(measure).ref = '2';
        ctx.viewer.scene.measurements = [measure];
        ctx.viewer.renderer.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
        const at = (clientX, clientY) => itemLabelAt(ctx.viewer, { clientX, clientY });
        for (const pinned of [true, false]) {
            updateItemLabel(measure, { viewer: ctx.viewer, session: ctx.session, schema: () => DEFAULT_SCHEMA, pinned: () => pinned });
            ctx.frame();
            measure.updateMatrixWorld(true);
            // The label stands 12 px over the point (500, 400): 10 px further up is inside the pin and the card
            expect(at(500, 378)).toBe(measure);
        }
        expect(at(500, 400)).toBeNull();
        expect(at(100, 100)).toBeNull();
        measure.visible = false;
        expect(at(500, 378)).toBeNull();
    });

    it('finds the open card over a nearer pin that it covers', () => {
        const ctx = setup();
        const card = point({ name: 'Shelter: roof slope' });
        const pin = point({ name: 'Spruce' });
        pin.points[0].position.set(0, 0, 10);
        pin.spheres[0].position.set(0, 0, 10);
        ctx.viewer.scene.measurements = [pin, card];
        ctx.viewer.renderer.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
        for (const m of [pin, card]) updateItemLabel(m, { viewer: ctx.viewer, session: ctx.session, schema: () => DEFAULT_SCHEMA, pinned: x => x === pin });
        ctx.frame();
        [pin, card].forEach(m => m.updateMatrixWorld(true));
        // The pin is nearer the camera, the card is drawn over it
        expect(itemLabelAt(ctx.viewer, { clientX: 500, clientY: 378 })).toBe(card);
    });

    it('draws the open card after the pins: Potree draws its scene in the order of its objects', () => {
        const { viewer, session } = setup();
        const parent = new globalThis.THREE.Object3D();
        const [open, other] = [point({ name: 'Open' }), point({ name: 'Other' })];
        parent.add(open, other);
        updateItemLabel(other, { viewer, session, schema: () => DEFAULT_SCHEMA, pinned: () => true });
        expect(parent.children).toEqual([open, other]);
        updateItemLabel(open, { viewer, session, schema: () => DEFAULT_SCHEMA, pinned: m => m !== open });
        expect(parent.children).toEqual([other, open]);
        expect(open.parent).toBe(parent);
    });
});

// On a phone an annotation is a pin as the measures are, or the open card, in the place of Potree's title (which the
// viewer's stylesheet hides for the classes); a larger screen keeps Potree's title, and its description tooltip
describe('updateAnnotationLabel', () => {
    const annotation = (props = {}) => {
        const created = new Potree.Annotation({ position: new globalThis.THREE.Vector3(0, 0, 0), title: 'West downpipe', description: 'Overflows at the corner', ...props });
        Object.assign(ensureProperties(created), { ref: '6', category: 'defect', severity: 'medium' });
        return created;
    };
    const elementOf = a => a.domElement[0];
    const labelOf = a => [...elementOf(a).children].find(child => child.classList.contains('ddb-annotation-label')) ?? null;
    /** The screen size of a label drawn `px` CSS px high on this view: Potree's (0.7 of the drawing) times the view's factor */
    const onScreen = px => `${px * 0.7 * measureLabelFactor(800)}px`;
    // What is written on the canvases (they share the spec's context)
    const texts = [];
    beforeAll(() => { context2d.fillText = text => texts.push(text); });

    it('draws the pin of the annotation, its reference ringed in the colour of its severity, at the size of the pins of the measures', () => {
        const { viewer } = setup();
        const gate = annotation();
        const pinned = vi.fn(() => true);
        texts.length = 0;
        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA, pinned });

        expect(pinned).toHaveBeenCalledWith(gate);
        expect(texts).toEqual(['6']);
        expect(context2d.strokeStyle).toBe(DEFAULT_SCHEMA.severities.find(s => s.id === 'medium').colour);
        const el = elementOf(gate);
        expect([...el.classList]).toEqual(['annotation', 'ddb-annotation--pinned']);
        expect(labelOf(gate).tagName).toBe('CANVAS');
        // 22 px and its 5 px tail, as the pin of a measure on the same view
        expect(labelOf(gate).style.height).toBe(onScreen(27));
        // Potree's title is still there, for a larger screen
        expect(el.querySelector('.annotation-label').textContent).toBe('West downpipe');
    });

    it('draws the open card, and Potree\'s title again with no pins (a larger screen): one label at a time', () => {
        const { viewer } = setup();
        const gate = annotation();
        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA, pinned: () => true });
        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA, pinned: () => false });
        const el = elementOf(gate);
        expect([...el.classList]).toEqual(['annotation', 'ddb-annotation--card']);
        expect(el.querySelectorAll('.ddb-annotation-label')).toHaveLength(1);
        expect(texts.slice(-3)).toEqual(['West downpipe', 'Defect · Medium', 'Overflows at the corner']);
        // Its name, its category and severity, and its description: three lines, taller than the pin
        expect(parseFloat(labelOf(gate).style.height)).toBeGreaterThan(parseFloat(onScreen(27)));

        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA });
        expect([...el.classList]).toEqual(['annotation']);
        expect(labelOf(gate)).toBeNull();
    });

    it('shows the description tooltip over Potree\'s title, and not over the pin or the card of a phone', () => {
        const { viewer, session } = setup();
        const gate = annotation();
        session.track.mockImplementation((target, type, fn) => target.addEventListener?.(type, fn));
        updateAnnotationTooltip(gate, { session });
        const enter = () => elementOf(gate).dispatchEvent(new MouseEvent('mouseenter', { clientX: 10, clientY: 10 }));

        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA, pinned: () => true });
        enter();
        expect(gate._descriptionTooltip.style.display).toBe('none');
        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA, pinned: () => false });
        enter();
        expect(gate._descriptionTooltip.style.display).toBe('none');

        updateAnnotationLabel(gate, { viewer, schema: () => DEFAULT_SCHEMA });
        enter();
        expect(gate._descriptionTooltip.style.display).toBe('block');
    });
});

describe('hideTooltips', () => {
    it('hides the shown description tooltips of the measures and the annotations, and leaves those without one alone', () => {
        const { viewer, session } = setup();
        const described = point({ name: 'Crepa', description: 'Crack in the roof' });
        const bare = point({ name: 'No description' });
        updateItemLabel(described, { viewer, session, schema: () => DEFAULT_SCHEMA });
        updateItemLabel(bare, { viewer, session, schema: () => DEFAULT_SCHEMA });
        expect(bare._itemLabelTooltip).toBeFalsy();
        described._itemLabelTooltip.style.display = 'block';
        const annotationTooltip = document.createElement('div');
        annotationTooltip.style.display = 'block';
        const annotations = [{}, { _descriptionTooltip: annotationTooltip }];
        viewer.scene.measurements = [described, bare];
        viewer.scene.annotations = { traverse: fn => annotations.forEach(fn) };

        hideTooltips(viewer);

        expect(described._itemLabelTooltip.style.display).toBe('none');
        expect(annotationTooltip.style.display).toBe('none');
    });
});

describe('updateItemLabel places the label above the value of its measure', () => {
    /** A measure of the real Potree through these points, with these options, and its values updated */
    function measureOf(points, options) {
        const measure = new Potree.Measure();
        Object.assign(measure, { name: 'Dry beach width', description: 'Vegetation edge to the wet/dry line.' }, options);
        points.forEach(([x, y, z]) => measure.addMarker(new globalThis.THREE.Vector3(x, y, z)));
        measure.update();
        return measure;
    }
    /** Potree's measuring tool sizes its labels at each frame (70 over the px of one unit at their distance) */
    function sizeLikePotree(measure, camera) {
        const labels = [...measure.edgeLabels, ...measure.angleLabels, measure.heightLabel, measure.areaLabel, measure.circleRadiusLabel];
        for (const label of labels) {
            const pxPerUnit = 800 / (2 * Math.tan(Math.PI / 6) * camera.position.distanceTo(label.position));
            const scale = 70 / pxPerUnit;
            label.scale.set(scale, scale, scale);
        }
    }
    /** The screen box of a label, in CSS px from the top left of the 1000 x 800 view (its sprite's center is its anchor) */
    function boxOf(label, camera) {
        const p = label.position.clone().project(camera);
        const x = ((p.x + 1) / 2) * 1000;
        const y = ((1 - p.y) / 2) * 800;
        const pxPerUnit = 800 / (2 * Math.tan(Math.PI / 6) * camera.position.distanceTo(label.position));
        const width = label.sprite.scale.x * label.scale.x * pxPerUnit;
        const height = label.sprite.scale.y * label.scale.y * pxPerUnit;
        const { x: cx, y: cy } = label.sprite.center;
        return { left: x - cx * width, right: x + (1 - cx) * width, top: y - (1 - cy) * height, bottom: y + cy * height };
    }
    /** Places the labels as a frame does, with the camera at this distance above the origin */
    function render(measure, distance) {
        const ctx = setup();
        ctx.camera.position.set(0, 0, distance);
        ctx.camera.lookAt(0, 0, 0);
        ctx.camera.updateMatrixWorld();
        updateItemLabel(measure, { viewer: ctx.viewer, session: ctx.session, schema: () => DEFAULT_SCHEMA });
        sizeLikePotree(measure, ctx.camera);
        ctx.frame();
        return ctx;
    }
    const expectStackedOver = (card, value) => {
        // The card's bottom edge is 4 px over the value's top edge, centred over it
        expect(value.top - card.bottom).toBeCloseTo(4, 3);
        expect((card.left + card.right) / 2).toBeCloseTo((value.left + value.right) / 2, 3);
    };

    it('stands over the length of a distance, at any zoom: zoomed out it no longer covers it', () => {
        for (const distance of [30, 300, 3000]) {
            const measure = measureOf([[-10, 0, 0], [10, 0, 0]], { showDistances: true, showArea: false, closed: false });
            const { camera } = render(measure, distance);
            expect(measure.edgeLabels[0].visible).toBe(true);
            expectStackedOver(boxOf(measure._itemLabel, camera), boxOf(measure.edgeLabels[0], camera));
        }
    });

    it('stands over the area of an area, and over the height of a height', () => {
        // The lengths of the sides off: with them, the card goes over the one it would cover (the card of a small area)
        const area = measureOf([[-10, -10, 0], [10, -10, 0], [0, 10, 0]], { showDistances: false, showArea: true, closed: true });
        const one = render(area, 100);
        expect(area.areaLabel.visible).toBe(true);
        expectStackedOver(boxOf(area._itemLabel, one.camera), boxOf(area.areaLabel, one.camera));

        const height = measureOf([[0, 0, 0], [5, 0, 3]], { showDistances: false, showHeight: true, showArea: false, closed: false });
        const two = render(height, 100);
        expect(height.heightLabel.visible).toBe(true);
        expectStackedOver(boxOf(height._itemLabel, two.camera), boxOf(height.heightLabel, two.camera));
    });

    it('stands over the middle length of a line of several sides', () => {
        const measure = measureOf([[-30, 0, 0], [-10, 0, 0], [10, 0, 0], [30, 0, 0]], { showDistances: true, showArea: false, closed: false });
        const { camera } = render(measure, 100);
        expectStackedOver(boxOf(measure._itemLabel, camera), boxOf(measure.edgeLabels[1], camera));
    });

    it('stands 12 px over the middle of the line when its values are not shown', () => {
        const measure = measureOf([[-10, 0, 0], [10, 0, 0]], { showDistances: false, showArea: false, closed: false });
        const { camera } = render(measure, 100);
        expect(measure.edgeLabels[0].visible).toBe(false);
        const card = boxOf(measure._itemLabel, camera);
        expect(card.bottom).toBeCloseTo(400 - 12, 3);
        expect((card.left + card.right) / 2).toBeCloseTo(500, 3);
    });

    it('follows its value when a point of the measure moves', () => {
        const measure = measureOf([[-10, 0, 0], [10, 0, 0]], { showDistances: true, showArea: false, closed: false });
        const { camera, frame } = render(measure, 100);
        measure.setPosition(1, new globalThis.THREE.Vector3(30, 0, 0));
        sizeLikePotree(measure, camera);
        frame();
        expectStackedOver(boxOf(measure._itemLabel, camera), boxOf(measure.edgeLabels[0], camera));
        expect(boxOf(measure.edgeLabels[0], camera).left).toBeGreaterThan(500);
    });
});

// A small area seen from far: the lengths of its sides are drawn near its area, and its card, over the area, would cover
// the one of the upper side; it stands above that one instead, still over the area, and covers none of them
describe('the card of a small area', () => {
    it('covers none of the lengths of its sides, and stays centred over its area', () => {
        const measure = new Potree.Measure();
        Object.assign(measure, { name: 'Area', showDistances: true, showArea: true, closed: true });
        [[-4, -3, 0], [4, -3, 0], [4, 3, 0], [-4, 3, 0]].forEach(([x, y, z]) => measure.addMarker(new globalThis.THREE.Vector3(x, y, z)));
        measure.update();
        const ctx = setup();
        ctx.camera.position.set(0, 0, 300);
        ctx.camera.lookAt(0, 0, 0);
        ctx.camera.updateMatrixWorld();
        updateItemLabel(measure, { viewer: ctx.viewer, session: ctx.session, schema: () => DEFAULT_SCHEMA });
        for (const label of [...measure.edgeLabels, measure.areaLabel]) {
            const scale = 70 / (800 / (2 * Math.tan(Math.PI / 6) * ctx.camera.position.distanceTo(label.position)));
            label.scale.set(scale, scale, scale);
        }
        ctx.frame();
        const box = label => {
            const p = label.position.clone().project(ctx.camera);
            const perUnit = 800 / (2 * Math.tan(Math.PI / 6) * ctx.camera.position.distanceTo(label.position));
            const w = label.sprite.scale.x * label.scale.x * perUnit;
            const h = label.sprite.scale.y * label.scale.y * perUnit;
            const x = ((p.x + 1) / 2) * 1000;
            const y = ((1 - p.y) / 2) * 800;
            const { x: cx, y: cy } = label.sprite.center;
            return { left: x - cx * w, right: x + (1 - cx) * w, top: y - (1 - cy) * h, bottom: y + cy * h };
        };
        const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const card = box(measure._itemLabel);
        const shown = measure.edgeLabels.filter(label => label.visible);
        expect(shown.length).toBe(4);
        // The upper side's length is right over the area: the card there would have covered it
        expect(shown.map(box).filter(edge => overlaps(edge, card))).toEqual([]);
        expect(overlaps(box(measure.areaLabel), card)).toBe(false);
        expect(card.bottom).toBeLessThan(box(measure.areaLabel).top);
        const area = box(measure.areaLabel);
        expect((card.left + card.right) / 2).toBeCloseTo((area.left + area.right) / 2, 3);
    });
});

// A small area at the opening zoom: Potree puts the label of its area in its middle, where the lengths of its sides are
// too, so the area was partly under them. The area goes up above the lengths it would cover, and comes back to the middle
// when the zoom leaves room for it there
describe('the label of the area of a small area', () => {
    function smallArea(named) {
        const measure = new Potree.Measure();
        Object.assign(measure, { ...(named ? { name: 'Area' } : {}), showDistances: true, showArea: true, closed: true });
        [[-4, -3, 0], [4, -3, 0], [4, 3, 0], [-4, 3, 0]].forEach(([x, y, z]) => measure.addMarker(new globalThis.THREE.Vector3(x, y, z)));
        measure.update();
        return measure;
    }
    // Potree's measuring tool sizes its labels at their distance before the frame's listeners run
    const sizeLabels = (measure, camera) => [...measure.edgeLabels, measure.areaLabel].forEach(label => {
        const scale = 70 / (800 / (2 * Math.tan(Math.PI / 6) * camera.position.distanceTo(label.position)));
        label.scale.set(scale, scale, scale);
    });
    const boxIn = camera => label => {
        const p = label.position.clone().project(camera);
        const perUnit = 800 / (2 * Math.tan(Math.PI / 6) * camera.position.distanceTo(label.position));
        const w = label.sprite.scale.x * label.scale.x * perUnit;
        const h = label.sprite.scale.y * label.scale.y * perUnit;
        const x = ((p.x + 1) / 2) * 1000;
        const y = ((1 - p.y) / 2) * 800;
        const { x: cx, y: cy } = label.sprite.center;
        return { left: x - cx * w, right: x + (1 - cx) * w, top: y - (1 - cy) * h, bottom: y + cy * h };
    };
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    function viewFrom(distance, measure, named) {
        const ctx = setup();
        ctx.viewer.scene.measurements = [measure];
        ctx.camera.position.set(0, 0, distance);
        ctx.camera.lookAt(0, 0, 0);
        ctx.camera.updateMatrixWorld();
        keepAreaLabelsClear(ctx.viewer, ctx.session);
        if (named) updateItemLabel(measure, { viewer: ctx.viewer, session: ctx.session, schema: () => DEFAULT_SCHEMA });
        sizeLabels(measure, ctx.camera);
        ctx.frame();
        return ctx;
    }

    it('stands clear of the lengths of its sides, above them, still centred over the area', () => {
        const measure = smallArea(false);
        const { camera } = viewFrom(300, measure, false);
        const box = boxIn(camera);
        const sides = measure.edgeLabels.filter(label => label.visible).map(box);
        expect(sides.length).toBe(4);
        const area = box(measure.areaLabel);
        expect(sides.filter(side => overlaps(side, area))).toEqual([]);
        expect(area.bottom).toBeLessThan(Math.min(...sides.map(side => side.top)));
        expect((area.left + area.right) / 2).toBeCloseTo(500, 3);
        // At the same distance from the camera: the size Potree gives it stays
        expect(camera.position.distanceTo(measure.areaLabel.position)).toBeCloseTo(300, 3);
    });

    it('has the card of the measure over it, covering none of the values', () => {
        const measure = smallArea(true);
        const { camera } = viewFrom(300, measure, true);
        const box = boxIn(camera);
        const card = box(measure._itemLabel);
        const values = [...measure.edgeLabels.filter(label => label.visible), measure.areaLabel].map(box);
        expect(values.filter(value => overlaps(value, card))).toEqual([]);
        expect(box(measure.areaLabel).top - card.bottom).toBeCloseTo(4, 3);
    });

    it('stays in the middle of the points when the lengths leave it room there, and comes back there after a zoom', () => {
        const measure = smallArea(false);
        const near = viewFrom(15, measure, false);
        expect(measure.areaLabel.position.toArray()).toEqual([0, 0, 0]);
        // Zoomed out it goes up; zoomed in again it is in the middle again (it does not drift)
        near.camera.position.set(0, 0, 300);
        near.camera.updateMatrixWorld();
        sizeLabels(measure, near.camera);
        near.frame();
        expect(measure.areaLabel.position.y).toBeGreaterThan(0);
        near.camera.position.set(0, 0, 15);
        near.camera.updateMatrixWorld();
        sizeLabels(measure, near.camera);
        near.frame();
        expect(measure.areaLabel.position.toArray()).toEqual([0, 0, 0]);
    });
});
