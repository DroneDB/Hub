/**
 * Picking and labels of Potree measurements: the measure under
 * the pointer, the label of a measure (its name, category, severity and description: itemLabel) that keeps its screen
 * size, the pin or card of an annotation on a phone, and the description tooltips of measures and annotations. Listeners and body-level nodes go through the viewer's
 * PotreeSession, so they are released with the viewer. Names and descriptions come from
 * saved files: they are escaped before they reach innerHTML.
 */
import { escapeHtml, textToHtml, htmlToText } from '@/libs/sanitize';
import { measureLabelFactor } from '@/libs/measureScale';
import { annotationFieldsOf } from '@/libs/potree/measureStyle';
import { refText } from '@/libs/map/annotationIds';
import { itemLabelClass, itemLabelLines, drawItemLabel, drawItemPin } from '@/libs/potree/itemLabel';

/** A raycaster from the camera through the pointer. */
function pointerRaycaster(viewer, event) {
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(mouse, viewer.scene.getActiveCamera());
    return raycaster;
}

/**
 * The measure under the pointer, or null: one of its marker spheres, its label (the card of its name, category and
 * description, the part a user points at) or a label of its values that Potree shows (a length, an area, a height, an
 * angle, a radius) is there. The nearest one when several are; a hidden measure is not picked.
 */
export function measureAt(viewer, event) {
    const raycaster = pointerRaycaster(viewer, event);
    let nearest = null;
    let nearestDistance = Infinity;
    for (const measure of viewer.scene.measurements || []) {
        if (measure.visible === false) continue;
        const targets = [...(measure.spheres || []), ...(measure._itemLabel ? [measure._itemLabel] : []), ...shownValueLabelsOf(measure)];
        if (!targets.length) continue;
        const [hit] = raycaster.intersectObjects(targets, true);
        if (hit && hit.distance < nearestDistance) {
            nearest = measure;
            nearestDistance = hit.distance;
        }
    }
    return nearest;
}

/**
 * The measure whose label (its card, or its pin) is under the pointer, or null. When several are, the one drawn on top
 * (the open card over the pins), then the nearest. A hidden measure is not found.
 */
export function itemLabelAt(viewer, event) {
    const raycaster = pointerRaycaster(viewer, event);
    let found = null;
    let foundOrder = -Infinity;
    let foundDistance = Infinity;
    for (const measure of viewer.scene.measurements || []) {
        if (measure.visible === false || !measure._itemLabel) continue;
        const [hit] = raycaster.intersectObject(measure._itemLabel, true);
        if (!hit) continue;
        const order = measure._itemLabel.sprite?.renderOrder ?? 0;
        if (order > foundOrder || (order === foundOrder && hit.distance < foundDistance)) {
            found = measure;
            foundOrder = order;
            foundDistance = hit.distance;
        }
    }
    return found;
}

/** The HTMLElement of an annotation (Potree keeps a jQuery object). */
export function annotationElement(annotation) {
    const dom = annotation && annotation.domElement;
    const el = dom && dom.jquery ? dom[0] : dom;
    return el instanceof HTMLElement ? el : null;
}

/** A fixed-position dark tooltip on document.body, owned by the session. */
function bodyTooltip(session, className, html) {
    const tooltip = document.createElement('div');
    tooltip.className = `${className} ddb-tooltip ddb-tooltip--dark`;
    tooltip.innerHTML = html;
    tooltip.style.cssText = 'position: fixed; display: none;';
    document.body.appendChild(session.adopt(tooltip));
    return tooltip;
}

const placeAt = (tooltip, x, y) => {
    tooltip.style.left = (x + 15) + 'px';
    tooltip.style.top = (y - 10) + 'px';
};

/**
 * Removes a measure's label, its tooltip and their listeners: when it is drawn again, and when the measure leaves the
 * scene (its per-frame handler and its tooltip would stay live until the viewer closed).
 * @param {any} measure
 * @param {{ viewer: any, session: import('@/libs/potree/potreeSession').PotreeSession }} ctx
 */
export function removeItemLabel(measure, { viewer, session }) {
    if (measure._itemLabel) {
        measure.remove(measure._itemLabel);
        measure._itemLabel.dispose?.();
    }
    if (measure._itemLabelTooltip) measure._itemLabelTooltip.remove();
    if (measure._labelUpdateHandler) session.untrack(viewer, 'update', measure._labelUpdateHandler);
    if (measure._tooltipHoverHandler) session.untrack(viewer.renderer.domElement, 'mousemove', measure._tooltipHoverHandler);
    measure._itemLabel = measure._itemLabelTooltip = measure._labelUpdateHandler = measure._tooltipHoverHandler = null;
}

/** How far above its point the label of a point stands, in CSS px (clear of the marker sphere). */
const POINT_LABEL_GAP_PX = 12;
/** How far above the label of its value (a length, a height, an area) the label of a measure stands, in CSS px. */
const VALUE_LABEL_GAP_PX = 4;
/** The render order of the open card among pins (they have Potree's 0): drawn after them, so over them. */
const OPEN_CARD_RENDER_ORDER = 1;

/**
 * Puts a measure after the other objects of its parent: Potree's renderer does not sort what it draws
 * (renderer.sortObjects is false), it draws the objects of a scene in their order, so the labels of this measure are
 * drawn over those of the others. The parent stays the same and no event is sent: only the order of drawing changes.
 * @param {any} measure
 */
function drawLast(measure) {
    const siblings = measure.parent?.children;
    const at = siblings ? siblings.indexOf(measure) : -1;
    if (at < 0 || at === siblings.length - 1) return;
    siblings.splice(at, 1);
    siblings.push(measure);
}
/** Potree's rule for the screen size of its labels: 70 over the projected radius of one unit (see its MeasuringTool). */
const POTREE_LABEL_SIZE = 70;

/** The size of the view in CSS px. */
const viewSize = viewer => ({ width: viewer.renderer.domElement.clientWidth || 1, height: viewer.renderer.domElement.clientHeight || 1 });

/**
 * The point `px` CSS px above `world` on the screen, at the same distance from the camera.
 * @param {any} camera
 * @param {any} world  a Vector3
 * @param {number} px
 * @param {number} height  the height of the view in CSS px
 */
function aboveOnScreen(camera, world, px, height) {
    const distance = camera.position.distanceTo(world);
    const ndc = world.clone().project(camera);
    ndc.y += (2 * px) / height;
    const point = ndc.unproject(camera);
    if (!camera.isPerspectiveCamera) return point;
    return point.sub(camera.position).normalize().multiplyScalar(distance).add(camera.position);
}

/**
 * How many CSS px one unit of the scene is at this distance from the camera (Potree's Utils.projectedRadius of 1).
 * @param {any} camera
 * @param {number} distance
 * @param {{ width: number, height: number }} size
 */
function pixelsPerUnit(camera, distance, { width, height }) {
    if (camera.isOrthographicCamera) return (camera.projectionMatrix.elements[0] * width) / 2;
    return height / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(distance, 1e-6));
}

/**
 * The scale that gives a label the screen size Potree gives its own at this distance, times the factor of a large view.
 * @param {any} camera
 * @param {number} distance
 * @param {{ width: number, height: number }} size
 */
function labelScale(camera, distance, size) {
    return (POTREE_LABEL_SIZE / pixelsPerUnit(camera, distance, size)) * measureLabelFactor(size.height);
}

/**
 * How many CSS px of the screen a CSS px of a label's drawing is, on this view: the sprite of a label is 0.01 a CSS px of
 * its drawing (itemLabelClass), scaled by labelScale. A label drawn in the page (an annotation's) takes this size too.
 * @param {{ width: number, height: number }} size
 */
const labelScreenRatio = size => (POTREE_LABEL_SIZE / 100) * measureLabelFactor(size.height);

/** The middle one of a list (the first of the two middle ones of an even list). */
const middleOf = list => list[Math.floor((list.length - 1) / 2)];

/** Whether Potree shows this label of a measure. */
const isShown = label => !!label && label.visible === true;

/**
 * The label of the value a measure shows, which its own label stands above: its area, its height or its radius, else the
 * middle one of the lengths of its sides or of its angles. Null when Potree shows none of them (a point, or values
 * turned off).
 * @param {any} measure
 */
function valueLabelOf(measure) {
    const single = [measure.areaLabel, measure.heightLabel, measure.circleRadiusLabel].find(isShown);
    if (single) return single;
    for (const labels of [measure.edgeLabels, measure.angleLabels]) {
        const shown = (labels || []).filter(isShown);
        if (shown.length) return middleOf(shown);
    }
    return null;
}

/**
 * The box of one of Potree's labels on the screen, in CSS px from the middle of the view, y up: its middle and its half
 * sizes (the sprite's center is its anchor).
 * @param {any} label  a Potree.TextSprite
 * @param {any} camera
 * @param {{ width: number, height: number }} size
 */
function screenBoxOf(label, camera, size) {
    const ndc = label.position.clone().project(camera);
    const perUnit = pixelsPerUnit(camera, camera.position.distanceTo(label.position), size);
    const width = (label.sprite?.scale.x ?? 0) * label.scale.x * perUnit;
    const height = (label.sprite?.scale.y ?? 0) * label.scale.y * perUnit;
    const cx = label.sprite?.center?.x ?? 0.5;
    const cy = label.sprite?.center?.y ?? 0.5;
    return { x: (ndc.x * size.width) / 2 + (0.5 - cx) * width, y: (ndc.y * size.height) / 2 + (0.5 - cy) * height, halfWidth: width / 2, halfHeight: height / 2 };
}

/** The labels of the values of a measure that Potree shows: its lengths, angles, area, height and radius. @param {any} measure */
const shownValueLabelsOf = measure => [...(measure.edgeLabels || []), ...(measure.angleLabels || []),
    measure.areaLabel, measure.heightLabel, measure.circleRadiusLabel].filter(isShown);

/**
 * The bottom edge (screen px from the middle of the view, y up) of a box `height` high and `halfWidth` half wide, centred
 * on `x`, that would stand at `bottom`: moved up above each of `boxes` it would cover, from the lowest up, a few px over
 * it, so that it covers none of them. The label-anchor rule of the card of a measure and of the label of an area.
 * @param {{ x: number, y: number, halfWidth: number, halfHeight: number }[]} boxes  screenBoxOf
 * @param {{ x: number, halfWidth: number, bottom: number, height: number }} box
 * @returns {number}
 */
function clearOf(boxes, { x, halfWidth, bottom, height }) {
    const near = boxes.filter(other => Math.abs(other.x - x) < halfWidth + other.halfWidth)
        .sort((a, b) => (a.y - a.halfHeight) - (b.y - b.halfHeight));
    let edge = bottom;
    for (const other of near) {
        if (other.y - other.halfHeight < edge + height && other.y + other.halfHeight > edge) edge = other.y + other.halfHeight + VALUE_LABEL_GAP_PX;
    }
    return edge;
}

/**
 * Where the bottom edge of the label of a measure goes this frame: a few px above the label of its value, so the two
 * read as one stack (name over value) and never cover each other, whatever the zoom; else above its middle point. When
 * the label there would cover another value of the measure (the lengths of the sides of a small area, under its name
 * over the area), it goes up above that one, the same few px over it, and stays over its value: it covers none of them
 * (clearOf).
 * @param {any} measure
 * @param {any} camera
 * @param {{ width: number, height: number }} size
 * @param {any} [card]  the label, whose drawing gives its size on the screen (labelScreenRatio)
 */
function labelAnchor(measure, camera, size, card) {
    const value = valueLabelOf(measure);
    if (!value) return aboveOnScreen(camera, middlePositionOf(measure.points), POINT_LABEL_GAP_PX, size.height);
    const own = screenBoxOf(value, camera, size);
    let bottom = own.y + own.halfHeight + VALUE_LABEL_GAP_PX;
    const ratio = 100 * labelScreenRatio(size);
    const halfWidth = ((card?.sprite?.scale.x ?? 0) * ratio) / 2;
    const height = (card?.sprite?.scale.y ?? 0) * ratio;
    if (halfWidth > 0 && height > 0) {
        const others = shownValueLabelsOf(measure).filter(label => label !== value).map(label => screenBoxOf(label, camera, size));
        bottom = clearOf(others, { x: own.x, halfWidth, bottom, height });
    }
    // From the point of the value's label, which is the middle of its box for Potree's labels
    return aboveOnScreen(camera, value.position, bottom - own.y + (0.5 - (value.sprite?.center?.y ?? 0.5)) * own.halfHeight * 2, size.height);
}

/** The middle of the points of a measure as Potree puts the label of its area there: the mean of the points. */
function centroidOf(points) {
    const sum = points[0].position.clone();
    for (const point of points.slice(1)) sum.add(point.position);
    return sum.divideScalar(points.length);
}

/**
 * Puts the label of the area of a measure, which Potree puts in the middle of its points, clear of the lengths of its
 * sides: a small area seen from far has them all near its middle, over and under the area. Each frame, from the middle
 * of the points (the label never drifts), it goes up above the lengths it would cover (clearOf), at the same distance
 * from the camera; the label of the measure (its card) then stands over it as over any value (labelAnchor).
 * @param {any} measure
 * @param {any} camera
 * @param {{ width: number, height: number }} size
 */
function placeAreaLabel(measure, camera, size) {
    const label = measure.areaLabel;
    if (!isShown(label) || !measure.points?.length) return;
    const middle = centroidOf(measure.points);
    label.position.copy(middle);
    const sides = (measure.edgeLabels || []).filter(isShown).map(edge => screenBoxOf(edge, camera, size));
    if (!sides.length) return;
    const own = screenBoxOf(label, camera, size);
    const bottom = own.y - own.halfHeight;
    const rise = clearOf(sides, { x: own.x, halfWidth: own.halfWidth, bottom, height: own.halfHeight * 2 }) - bottom;
    if (rise > 0) label.position.copy(aboveOnScreen(camera, middle, rise, size.height));
}

/**
 * Each frame, once Potree's measuring tool has placed and sized the labels of the values (and before the labels of the
 * measures stand over them): the label of the area of each measure clear of the lengths of its sides (placeAreaLabel).
 * @param {any} viewer
 * @param {{ track: (target: any, type: string, handler: Function) => any }} session  removes the listener on dispose
 */
export function keepAreaLabelsClear(viewer, session) {
    session.track(viewer, 'update', () => {
        const camera = viewer.scene.getActiveCamera();
        const size = viewSize(viewer);
        for (const measure of viewer.scene.measurements || []) placeAreaLabel(measure, camera, size);
    });
}

/** The middle of the points of a measure: its middle point, or the middle of its two middle points (a line's middle). */
function middlePositionOf(points) {
    const first = middleOf(points).position;
    if (points.length % 2) return first.clone();
    return first.clone().add(points[points.length / 2].position).multiplyScalar(0.5);
}

/**
 * The text of an item of the viewer, as its label shows it: its reference, its name and description as text, and its
 * category and severity.
 * @param {any} item  a Potree.Measure or Potree.Annotation
 * @param {string} name  as text
 * @param {string} description  as text
 */
const labelItemOf = (item, name, description) => {
    const { ref, category, severity } = annotationFieldsOf(item);
    return { ref: refText(ref), name, description, category, severity };
};
const measureItemOf = measure => labelItemOf(measure, htmlToText(measure.name), measure.description || '');
// Potree holds the title and the description of an annotation as HTML
const annotationItemOf = annotation => labelItemOf(annotation, htmlToText(annotation.title), htmlToText(annotation.description));

/**
 * (Re)draws the label of a measure (itemLabel: its name, its category and severity, its description) as a sprite of
 * constant screen size, with the whole description in a tooltip while the pointer is over it. The label stands above the
 * label of the measure's value (its length, height or area); a point shows it above the point instead of its
 * coordinates. An item with nothing to show has no label (and a point its coordinates). A pinned item (`pinned`) shows
 * its pin in the same place: its reference, ringed in the colour of its severity.
 * @param {any} measure
 * @param {{ viewer: any, session: import('@/libs/potree/potreeSession').PotreeSession, schema?: () => any,
 *   pinned?: (measure: any) => boolean }} ctx
 *   schema: the organization's categories and severities, for their names and the colour of a severity;
 *   pinned: whether the measure shows its pin and not its card; with none (a larger screen) every measure shows its card
 */
export function updateItemLabel(measure, ctx) {
    const { viewer, session } = ctx;
    removeItemLabel(measure, ctx);
    const item = measureItemOf(measure);
    const lines = itemLabelLines(item, ctx.schema?.());
    if (!lines.length || !measure.points || !measure.points.length) return;

    const ItemLabel = itemLabelClass(Potree);
    const label = new ItemLabel('');
    label.material.depthTest = false;
    label.material.opacity = 1;
    if (!ctx.pinned) {
        label.setLines(lines);
    } else if (ctx.pinned(measure)) {
        label.setPin({ text: item.ref, colour: lines.find(line => line.colour)?.colour });
    } else {
        // The one open card among the pins lies over them
        label.setLines(lines);
        label.sprite.renderOrder = OPEN_CARD_RENDER_ORDER;
        drawLast(measure);
    }
    // The label stands above its anchor (labelAnchor): its bottom edge is there
    if (label.sprite?.center) label.sprite.center.set(0.5, 0);

    // Each frame, after Potree's measuring tool placed and sized its own labels: the place (it follows a moved point and
    // the size of the value's label), the screen size, and a point's coordinates hidden (Potree shows them again at each
    // update of the measure)
    const place = () => {
        if (!measure.points.length) return;
        const camera = viewer.scene.getActiveCamera();
        const size = viewSize(viewer);
        label.position.copy(labelAnchor(measure, camera, size, label));
        if (measure.points.length === 1) (measure.coordinateLabels || []).forEach(coordinates => { coordinates.visible = false; });
        const scale = labelScale(camera, camera.position.distanceTo(label.position), size);
        label.scale.set(scale, scale, scale);
    };
    place();
    measure._labelUpdateHandler = place;
    session.track(viewer, 'update', place);
    measure._itemLabel = label;
    measure.add(label);

    if (!item.description.trim()) return;
    const tooltip = bodyTooltip(session, 'potree-measurement-tooltip',
        `${item.name.trim() ? `<strong>${escapeHtml(item.name)}</strong><br>` : ''}${escapeHtml(item.description)}`);
    measure._itemLabelTooltip = tooltip;
    const dom = viewer.renderer.domElement;
    measure._tooltipHoverHandler = event => {
        if (pointerRaycaster(viewer, event).intersectObject(label, true).length > 0) {
            const p = label.position.clone().project(viewer.scene.getActiveCamera());
            const rect = dom.getBoundingClientRect();
            placeAt(tooltip, ((p.x + 1) / 2) * rect.width + rect.left, ((-p.y + 1) / 2) * rect.height + rect.top);
            tooltip.style.display = 'block';
        } else {
            tooltip.style.display = 'none';
        }
    };
    session.track(dom, 'mousemove', measure._tooltipHoverHandler);
}

/**
 * Hides the description tooltips of the measures and the annotations. A dialog over the view takes the pointer: the
 * view hears no move that would hide the tooltip under it, which would stay over the dialog.
 * @param {any} viewer
 */
export function hideTooltips(viewer) {
    const hide = tooltip => { if (tooltip) tooltip.style.display = 'none'; };
    (viewer.scene.measurements || []).forEach(measure => hide(measure._itemLabelTooltip));
    viewer.scene.annotations?.traverse?.(annotation => hide(annotation._descriptionTooltip));
}

/** The classes of an annotation drawn as its pin or as its card (the stylesheet of the viewer hides Potree's title). */
const ANNOTATION_PINNED = 'ddb-annotation--pinned';
const ANNOTATION_CARD = 'ddb-annotation--card';
const ANNOTATION_LABEL = 'ddb-annotation-label';

/** Whether the annotation is drawn as its pin or its card (a phone), not as Potree's title. */
const drawnAsLabel = el => el.classList.contains(ANNOTATION_PINNED) || el.classList.contains(ANNOTATION_CARD);

/**
 * (Re)draws an annotation for the screen. Where the measures are pins (`pinned`: a phone), the annotation is one too,
 * drawn as theirs are, with its reference, and the open one is its card: its name, its category and severity, and its
 * description. They take the place of Potree's title, which is larger than a pin and takes the taps on the pins it
 * covers, and of Potree's description, which is wider than a phone. With no `pinned` (a larger screen) the annotation
 * is Potree's title again.
 * @param {any} annotation
 * @param {{ viewer: any, schema?: () => any, pinned?: (item: any) => boolean }} ctx  as for updateItemLabel
 */
export function updateAnnotationLabel(annotation, ctx) {
    const el = annotationElement(annotation);
    if (!el) return;
    [...el.children].find(child => child.classList.contains(ANNOTATION_LABEL))?.remove();
    el.classList.remove(ANNOTATION_PINNED, ANNOTATION_CARD);
    if (!ctx.pinned) return;

    const item = annotationItemOf(annotation);
    const lines = itemLabelLines(item, ctx.schema?.());
    const pinned = ctx.pinned(annotation);
    // The size of the pins and cards of the measures, drawn for the screen's pixels
    const scale = labelScreenRatio(viewSize(ctx.viewer));
    const ratio = (globalThis.devicePixelRatio || 1) * scale;
    const { canvas, width, height } = pinned
        ? drawItemPin({ text: item.ref, colour: lines.find(line => line.colour)?.colour }, ratio)
        : drawItemLabel(lines.length ? lines : [{ text: 'Annotation', kind: 'name' }], ratio);
    canvas.className = ANNOTATION_LABEL;
    canvas.style.width = `${width * scale}px`;
    canvas.style.height = `${height * scale}px`;
    el.appendChild(canvas);
    el.classList.add(pinned ? ANNOTATION_PINNED : ANNOTATION_CARD);
}

/**
 * The description tooltip of an annotation shown as Potree's title, while the mouse is over it. An annotation drawn as
 * its pin or card (a phone) has none: its card shows the description, and a finger's tap would show the tooltip too.
 * @param {any} annotation
 * @param {{ session: import('@/libs/potree/potreeSession').PotreeSession }} ctx
 */
export function updateAnnotationTooltip(annotation, { session }) {
    if (annotation._descriptionTooltip) annotation._descriptionTooltip.remove();
    (annotation._tooltipHandlers || []).forEach(([target, type, fn]) => session.untrack(target, type, fn));
    annotation._descriptionTooltip = null;
    annotation._tooltipHandlers = [];
    const el = annotationElement(annotation);
    // Potree holds the description as HTML: the tooltip shows its text, escaped once, with its line breaks
    const text = htmlToText(annotation.description);
    if (!el || !text.trim()) return;

    const tooltip = bodyTooltip(session, 'potree-annotation-tooltip', textToHtml(text));
    annotation._descriptionTooltip = tooltip;
    const handlers = [
        [el, 'mouseenter', e => {
            if (drawnAsLabel(el)) return;
            placeAt(tooltip, e.clientX, e.clientY);
            tooltip.style.display = 'block';
        }],
        [el, 'mousemove', e => placeAt(tooltip, e.clientX, e.clientY)],
        [el, 'mouseleave', () => { tooltip.style.display = 'none'; }]
    ];
    handlers.forEach(([target, type, fn]) => session.track(target, type, fn));
    annotation._tooltipHandlers = handlers;
}
