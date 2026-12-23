/**
 * Every measurement has one label, whether it was drawn or read from a saved file, and after its annotation is
 * edited, a point moved or the move undone: a point's has its move, edit, copy and delete buttons. The labels toggle
 * shows them always (the default) or only while their annotation is hovered or tapped, and the hide toggle takes every
 * annotation and measurement off the map.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Point from 'ol/geom/Point';
import Feature from 'ol/Feature';
import Collection from 'ol/Collection';
import { fromLonLat } from 'ol/proj';
import { ModifyEvent } from 'ol/interaction/Modify';
import { TranslateEvent } from 'ol/interaction/Translate';
import MeasureControls from './measureControl';
import MeasurementPropertiesDialog from '@/components/measurements/MeasurementPropertiesDialog.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import { PREF, getPref, setPref, _resetPrefListenersForTests } from '@/libs/preferences';
import { readSource, ruleOf } from '@/specs/cssSource';
import { isLabelShown, LABEL_OPEN_CLASS, LABELS_ON_HOVER_CLASS, LABELS_INERT_CLASS, ANNOTATIONS_HIDDEN_CLASS } from '../measureLabel';
import { EPSG_32632_WKT } from '../surveyCrs.fixtures';

let control;
let map;
/** The props of the dialogs the control opened, the last one last; `answer` closes one with a result */
let dialogs;

beforeEach(() => {
    _resetPrefListenersForTests();
    localStorage.clear();
    dialogs = [];
    control = new MeasureControls({
        openDialog: (component, props) => {
            let answer;
            const handle = new Promise(resolve => { answer = resolve; });
            dialogs.push({ ...props, component, answer });
            return Object.assign(handle, { close: vi.fn() });
        },
        getGroups: () => [{ id: 'g1', name: 'North' }]
    });
    const target = document.createElement('div');
    document.body.appendChild(target);
    map = new OlMap({ target, view: new View({ center: [0, 0], zoom: 10 }) });
    control.setMap(map);
});
afterEach(() => {
    control.setMap(null);
    map.setTarget(undefined);
});

const SAVED_POINT = {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [31.136198, -23.939526] },
    properties: { measurementType: 'point', stroke: '#ffc107', latitude: -23.939526, longitude: 31.136198 }
};
const LINE = {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[31.1361, -23.9395], [31.1371, -23.9395]] },
    properties: { measurementType: 'length' }
};

const CONTOUR = {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[31.1361, -23.9395], [31.1371, -23.9395]] },
    properties: { measurementType: 'contour', level: 10 }
};

/** The labels on the map */
const popups = () => map.getOverlays().getArray().map(o => o.getElement()).filter(el => el.classList.contains('ol-label'));
const button = (popup, action) => /** @type {HTMLElement} */ (popup.querySelector(`.ol-label-${action}`));
/** Whether the map shows a label now */
const shown = label => isLabelShown(label, map.getViewport());
/** Lets the answer of a question reach the code that awaited it */
const settled = () => new Promise(resolve => setTimeout(resolve));
const importSaved = (...features) => control.importFromGeoJSON({ type: 'FeatureCollection', features }).features;

describe('the popup of a saved point annotation', () => {
    it('edited from its own button: the point keeps one popup, which shows the description and keeps its buttons', () => {
        const [point] = importSaved(SAVED_POINT);
        expect(popups()).toHaveLength(1);

        button(popups()[0], 'edit').click();
        dialogs.at(-1).onSave({ name: '', stroke: '#ff0000', description: 'Ciao', groupId: '' });

        expect(popups()).toHaveLength(1);
        const [popup] = popups();
        expect(popup.textContent).toContain('Ciao');
        for (const action of ['edit', 'copy', 'delete']) expect(button(popup, action)).not.toBeNull();
        expect(point.get('description')).toBe('Ciao');
        expect(point.get('stroke')).toBe('#ff0000');
    });

    it('edited a second time from the new popup, the dialog edits the same point', () => {
        const [point] = importSaved(SAVED_POINT);
        button(popups()[0], 'edit').click();
        dialogs.at(-1).onSave({ name: '', stroke: '#ffc107', description: 'first', groupId: '' });
        button(popups()[0], 'edit').click();
        expect(dialogs.at(-1).feature.get('description')).toBe('first');
        dialogs.at(-1).onSave({ name: '', stroke: '#ffc107', description: 'second', groupId: '' });
        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('second');
        expect(point.get('description')).toBe('second');
    });

    it('deleted from its button once the user confirms: the point and its popup leave the map', async () => {
        importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, name: 'Gate' } });
        button(popups()[0], 'delete').click();

        // The button asks first, as every delete of the Hub does: nothing is gone yet
        const question = dialogs.at(-1);
        expect(question.component).toBe(ConfirmDialog);
        expect(question.title).toBe('Delete annotation “Gate”');
        expect(question.confirmText).toBe('Delete');
        expect(question.confirmButtonClass).toBe('danger');
        expect(control.source.getFeatures()).toHaveLength(1);

        question.answer('confirm');
        await settled();
        expect(control.source.getFeatures()).toHaveLength(0);
        expect(popups()).toHaveLength(0);
    });

    // A point with no name is called by the first line of its description, as it reads, else by its kind
    it('names a point with no name by the first line of its description, else by its kind', () => {
        importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, description: '\n**Loose sections** at laydown C\nChock them' } });
        button(popups()[0], 'delete').click();
        expect(dialogs.at(-1).title).toBe('Delete annotation “Loose sections at laydown C”');
        control.source.clear();
        importSaved(SAVED_POINT);
        button(popups().at(-1), 'delete').click();
        expect(dialogs.at(-1).title).toBe('Delete annotation “Point”');
    });

    it('kept when the question of its delete button is cancelled', async () => {
        importSaved(SAVED_POINT);
        button(popups()[0], 'delete').click();
        dialogs.at(-1).answer('cancel');
        await settled();
        expect(control.source.getFeatures()).toHaveLength(1);
        expect(popups()).toHaveLength(1);
    });

    it('keeps its buttons when the point is moved and the move undone', () => {
        const [point] = importSaved(SAVED_POINT);
        control.saveToUndoStack(point);
        point.getGeometry().setCoordinates(fromLonLat([31.14, -23.94]));
        control.showLabel(point);
        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('-23.940000, 31.140000');

        control.undo();

        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('-23.939526, 31.136198');
        expect(button(popups()[0], 'edit')).not.toBeNull();
    });
});

describe('the popup of a drawn point annotation', () => {
    const drawn = () => {
        const point = new Feature({ geometry: new Point(fromLonLat([9, 45])), measurementType: 'point' });
        control.source.addFeature(point);
        control.openPropertiesDialog(point, { isNew: true });
        return point;
    };

    it('has the buttons of a saved one once its annotation is saved', () => {
        drawn();
        dialogs.at(-1).onSave({ name: '', stroke: '#ffc107', description: 'Gate', groupId: '' });
        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('Gate');
        for (const action of ['edit', 'copy', 'delete']) expect(button(popups()[0], action)).not.toBeNull();
    });

    it('is not shown when its annotation is discarded: the point is removed', () => {
        drawn();
        dialogs.at(-1).onDiscard();
        expect(control.source.getFeatures()).toHaveLength(0);
        expect(popups()).toHaveLength(0);
    });
});

const AREA = {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[31.1361, -23.9395], [31.1371, -23.9395], [31.1371, -23.9385], [31.1361, -23.9395]]] },
    properties: { measurementType: 'area', ref: 3 }
};

describe('hovering a measurement', () => {
    // A contour (made by a tool, by the hundred) and the analysis overlays show their label while hovered only
    it('opens the label of the hovered measurement and closes it again, whatever its kind', () => {
        for (const feature of importSaved(SAVED_POINT, LINE, AREA, CONTOUR)) {
            const label = feature.get('measureTooltipElement');
            expect(shown(label)).toBe(feature.get('measurementType') !== 'contour');
            control._setHoveredFeature(feature);
            expect(label.classList.contains(LABEL_OPEN_CLASS)).toBe(true);
            expect(shown(label)).toBe(true);
            control._setHoveredFeature(null);
            expect(label.classList.contains(LABEL_OPEN_CLASS)).toBe(false);
        }
    });

    it('places the label it opens or closes, and no other', () => {
        const [point, line] = importSaved(SAVED_POINT, LINE);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
        const read = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () {
            measured.push(this);
            opened.push(this.classList.contains(LABEL_OPEN_CLASS));
            return 120;
        });
        const measured = [];
        const opened = [];
        map.getPixelFromCoordinate = () => [100, 100];
        map.getSize = () => [400, 300];
        control._setHoveredFeature(point);
        expect(measured).toEqual([point.get('measureTooltipElement')]);
        control._setHoveredFeature(line);
        expect(measured.slice(1)).toEqual([point, line].map(f => f.get('measureTooltipElement')));

        // All were placed around the open one: they are placed again when it closes, before the next one opens
        map.dispatchEvent('moveend');
        measured.length = 0;
        opened.length = 0;
        control._setHoveredFeature(point);
        expect(measured).toHaveLength(3);
        expect(measured[2]).toBe(point.get('measureTooltipElement'));
        expect(opened).toEqual([false, false, true]);
        read.mockRestore();
        vi.restoreAllMocks();
    });

    it('keeps the label of a selected measurement open', () => {
        const [line] = importSaved(LINE);
        control.setListSelection([line]);
        control._setHoveredFeature(line);
        control._setHoveredFeature(null);
        expect(line.get('measureTooltipElement').classList.contains(LABEL_OPEN_CLASS)).toBe(true);
        control.setListSelection([]);
        expect(line.get('measureTooltipElement').classList.contains(LABEL_OPEN_CLASS)).toBe(false);
    });

    it('opens the label of a measurement tapped on its label, and edits it from a double click on the label', () => {
        const [line] = importSaved(LINE);
        const label = line.get('measureTooltipElement');
        const originalEvent = { target: label.querySelector('.ol-label-value') };
        map.dispatchEvent({ type: 'singleclick', pixel: [10, 10], originalEvent });
        expect(label.classList.contains(LABEL_OPEN_CLASS)).toBe(true);
        map.dispatchEvent({ type: 'dblclick', pixel: [10, 10], originalEvent, stopPropagation: () => {}, preventDefault: () => {} });
        expect(dialogs.at(-1).feature).toBe(line);
    });

    it('deletes a line from the button of its label once the user confirms', async () => {
        const [line] = importSaved(LINE);
        button(line.get('measureTooltipElement'), 'delete').click();
        expect(dialogs.at(-1).component).toBe(ConfirmDialog);
        dialogs.at(-1).answer('confirm');
        await settled();
        expect(control.source.getFeatures()).toHaveLength(0);
        expect(popups()).toHaveLength(0);
    });

    it('keeps the buttons of a label while a vertex of its line is dragged', () => {
        const [line] = importSaved(LINE);
        const label = line.get('measureTooltipElement');
        const edit = button(label, 'edit');
        const before = label.querySelector('.ol-label-value').textContent;
        line.getGeometry().appendCoordinate(fromLonLat([31.139, -23.9395]));
        control.updateMeasurementValue(line);
        expect(label.querySelector('.ol-label-value').textContent).not.toBe(before);
        expect(button(label, 'edit')).toBe(edit);
    });
});

describe('the labels toggle', () => {
    const toggle = () => control.btnCallouts;
    const onHover = () => map.getViewport().classList.contains(LABELS_ON_HOVER_CLASS);

    it('hides, on hover, the labels that are not open: a rule of the map CSS', () => {
        const css = readSource(__dirname, '../../../../css/map-labels.css');
        expect(css).toContain('.ol-labels-on-hover .ol-label:not(.ol-label-open),');
        expect(ruleOf(css, '.ol-annotations-hidden .ol-label')).toMatch(/display:\s*none/);
    });

    it('is shown while the map has a measurement, pressed: labels always shown', () => {
        expect(toggle().style.display).toBe('none');
        importSaved(LINE);
        expect(toggle().style.display).toBe('block');
        expect(toggle().getAttribute('aria-pressed')).toBe('true');
        expect(toggle().classList.contains('active')).toBe(true);
        expect(onHover()).toBe(false);
    });

    it('switches to labels on hover and back, and keeps the choice as the preference', () => {
        importSaved(SAVED_POINT);
        toggle().click();
        expect(onHover()).toBe(true);
        expect(toggle().getAttribute('aria-pressed')).toBe('false');
        expect(toggle().title).toMatch(/Click to always show them/);
        expect(getPref(PREF.SHOW_POINT_CALLOUTS, true)).toBe(false);
        toggle().click();
        expect(onHover()).toBe(false);
        expect(getPref(PREF.SHOW_POINT_CALLOUTS, false)).toBe(true);
    });

    it('starts on hover when the user chose it, and follows a change of the preference made elsewhere', () => {
        control.setMap(null);
        setPref(PREF.SHOW_POINT_CALLOUTS, false);
        control = new MeasureControls({ openDialog: () => ({ close: vi.fn() }) });
        control.setMap(map);
        expect(onHover()).toBe(true);
        expect(control.btnCallouts.getAttribute('aria-pressed')).toBe('false');
        setPref(PREF.SHOW_POINT_CALLOUTS, true);
        expect(onHover()).toBe(false);
        expect(control.btnCallouts.getAttribute('aria-pressed')).toBe('true');
    });

    it('on hover: the label of a point, a line or an area shows while its annotation is hovered', () => {
        const features = importSaved(SAVED_POINT, LINE, AREA);
        toggle().click();
        expect(popups().map(shown)).toEqual([false, false, false]);
        control._setHoveredFeature(features[1]);
        expect(popups().map(shown)).toEqual([false, true, false]);
        control._setHoveredFeature(features[2]);
        expect(popups().map(shown)).toEqual([false, false, true]);
        control._setHoveredFeature(null);
        expect(popups().map(shown)).toEqual([false, false, false]);
    });

    it('on hover: the callout stays on show while the pointer moves from its point onto it, and goes when it leaves', () => {
        const [point] = importSaved(SAVED_POINT);
        toggle().click();
        const at = vi.spyOn(control, '_measurementAt').mockReturnValue(point);
        const move = target => map.dispatchEvent({ type: 'pointermove', pixel: [10, 10], dragging: false, originalEvent: { target } });
        move(map.getViewport());
        const [popup] = popups();
        expect(shown(popup)).toBe(true);
        // Over the label there is no measurement under the pointer, but the label is the hovered point's
        at.mockReturnValue(null);
        move(button(popup, 'edit'));
        expect(shown(popup)).toBe(true);
        move(map.getViewport());
        expect(shown(popup)).toBe(false);
    });

    it('a pointer on a callout hovers its point, not the measurement under the callout', () => {
        const [point, line] = importSaved(SAVED_POINT, LINE);
        vi.spyOn(control, '_measurementAt').mockReturnValue(line);
        map.dispatchEvent({ type: 'pointermove', pixel: [10, 10], dragging: false, originalEvent: { target: button(popups()[0], 'copy') } });
        expect(control._hoveredFeature).toBe(point);
        map.dispatchEvent({ type: 'pointermove', pixel: [10, 10], dragging: false, originalEvent: { target: map.getViewport() } });
        expect(control._hoveredFeature).toBe(line);
    });

    it('on hover: a tap on a point shows its callout, and a tap elsewhere hides it (a touch screen has no hover)', () => {
        const [point] = importSaved(SAVED_POINT);
        toggle().click();
        const at = vi.spyOn(control, '_measurementAt').mockReturnValue(point);
        map.dispatchEvent({ type: 'singleclick', pixel: [10, 10] });
        expect(shown(popups()[0])).toBe(true);
        at.mockReturnValue(null);
        map.dispatchEvent({ type: 'singleclick', pixel: [200, 200] });
        expect(shown(popups()[0])).toBe(false);
    });

    it('on hover: the callout of the point being edited stays on show after its annotation is saved', () => {
        const [point] = importSaved(SAVED_POINT);
        toggle().click();
        control._setHoveredFeature(point);
        button(popups()[0], 'edit').click();
        dialogs.at(-1).onSave({ name: '', stroke: '#ffc107', description: 'Ciao', groupId: '' });
        expect(popups()).toHaveLength(1);
        expect(shown(popups()[0])).toBe(true);
    });

    it('leaves the map showing every label once the control is off it', () => {
        importSaved(SAVED_POINT);
        toggle().click();
        control.setMap(null);
        expect(onHover()).toBe(false);
    });
});

describe('the hide toggle', () => {
    const toggle = () => control.btnHide;
    const hidden = () => map.getViewport().classList.contains(ANNOTATIONS_HIDDEN_CLASS);

    it('hides the layer and the labels, keeps the hidden groups hidden when shown again, and stores nothing', () => {
        const [point, line] = importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, groupId: 'g1' } }, LINE);
        control.setGroupVisibility('g1', false);
        expect(toggle().getAttribute('aria-label')).toBe('Hide annotations and measurements');
        const stored = localStorage.length;

        toggle().click();

        expect(hidden()).toBe(true);
        expect(control.getLayer().getVisible()).toBe(false);
        expect(popups().map(shown)).toEqual([false, false]);
        expect(toggle().getAttribute('aria-pressed')).toBe('true');
        expect(toggle().getAttribute('aria-label')).toBe('Show annotations and measurements');
        expect(localStorage).toHaveLength(stored);

        toggle().click();

        expect(hidden()).toBe(false);
        expect(control.getLayer().getVisible()).toBe(true);
        expect(control.isFeatureVisible(point)).toBe(false);
        expect([shown(point.get('measureTooltipElement')), shown(line.get('measureTooltipElement'))]).toEqual([false, true]);
    });

    it('ends the tool in use, and nothing hidden is hovered, tapped or erased', () => {
        const [line] = importSaved(LINE);
        map.forEachFeatureAtPixel = (pixel, callback) => callback(line, control.getLayer());
        control.onSelect('erase');

        toggle().click();

        expect(control.selectedTool).toBeNull();
        expect(control.eraseAt(map, [0, 0])).toBeNull();
        map.dispatchEvent({ type: 'singleclick', pixel: [10, 10] });
        expect(line.get('measureTooltipElement').classList.contains(LABEL_OPEN_CLASS)).toBe(false);
        expect(control.source.getFeatures()).toHaveLength(1);
    });

    it('stays on when a file is loaded', () => {
        toggle().click();
        importSaved(LINE);
        expect(hidden()).toBe(true);
        expect(popups().map(shown)).toEqual([false]);
    });

    it.each([
        ['a tool is selected', () => control.onSelect('length')],
        ['the edit mode starts', () => control.toggleEditMode()],
        ['another drawing takes the tools', () => control.setToolsDisabled(true)],
        ['the properties of a measurement open', () => control.openPropertiesDialog(control.source.getFeatures()[0])],
        ['a measurement is shown on the map', () => control.fitFeatures(control.source.getFeatures())],
        ['a link frames its annotation', () => control.focusItem('a1')]
    ])('shows everything again when %s', (_, act) => {
        importSaved({ ...LINE, properties: { ...LINE.properties, id: 'a1' } });
        toggle().click();
        act();
        expect(hidden()).toBe(false);
        expect(control.getLayer().getVisible()).toBe(true);
        expect(toggle().getAttribute('aria-pressed')).toBe('false');
    });
});

describe('the labels while something else has the pointer', () => {
    const inert = () => map.getViewport().classList.contains(LABELS_INERT_CLASS);

    it.each([
        ['a tool', () => control.onSelect('area'), () => control.handleStop()],
        ['the edit mode', () => control.toggleEditMode(), () => control.toggleEditMode()],
        ['another drawing', () => control.setToolsDisabled(true), () => control.setToolsDisabled(false)]
    ])('take no event while %s is active', (_, start, stop) => {
        expect(inert()).toBe(false);
        start();
        expect(inert()).toBe(true);
        stop();
        expect(inert()).toBe(false);
    });
});

describe('the properties dialog of a point', () => {
    it('keeps the popup of the point, with its buttons, when its name is saved', () => {
        const [point] = importSaved(SAVED_POINT);
        control.openPropertiesDialog(point);
        dialogs.at(-1).onSave({ name: 'Gate' });
        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('Gate');
        for (const action of ['edit', 'copy', 'delete']) expect(button(popups()[0], action)).not.toBeNull();
    });
});

describe('the dialog of a point annotation', () => {
    const opened = () => dialogs.at(-1);

    it('is the properties dialog, with Delete and the groups, from the edit button and from a double click alike', () => {
        const [point] = importSaved(SAVED_POINT);
        button(popups()[0], 'edit').click();
        const fromButton = opened();
        vi.spyOn(control, '_measurementAt').mockReturnValue(point);
        map.dispatchEvent({ type: 'dblclick', pixel: [10, 10], stopPropagation: () => {}, preventDefault: () => {} });
        const fromDoubleClick = opened();
        for (const props of [fromButton, fromDoubleClick]) {
            expect(props.component).toBe(MeasurementPropertiesDialog);
            expect(props.feature).toBe(point);
            expect(props.geometryType).toBe('Point');
            expect(props.showDelete).toBe(true);
            expect(props.isNew).toBe(false);
            expect(props.groups).toEqual([{ id: 'g1', name: 'North' }]);
        }
    });

    it('is the same dialog for a point just placed, as a new one; Save adds its callout, Discard removes it', () => {
        const placed = () => {
            const point = new Feature({ geometry: new Point(fromLonLat([9, 45])), measurementType: 'point' });
            control.source.addFeature(point);
            control.openPropertiesDialog(point, { isNew: true });
            return point;
        };
        placed();
        expect(opened().component).toBe(MeasurementPropertiesDialog);
        expect(opened().isNew).toBe(true);
        opened().onSave({ name: 'Gate', description: '', stroke: '#ffc107', groupId: 'g1' });
        expect(popups()).toHaveLength(1);
        expect(control.source.getFeatures()[0].get('groupId')).toBe('g1');
        expect(control.btnCallouts.style.display).toBe('block');

        placed();
        opened().onDiscard();
        expect(control.source.getFeatures()).toHaveLength(1);
    });

    it('takes a point out of its group when it is saved with none', () => {
        const [point] = importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, groupId: 'g1' } });
        control.openPropertiesDialog(point);
        opened().onSave({ name: '', description: '', stroke: '#ffc107', groupId: '' });
        expect(point.get('groupId')).toBeUndefined();
    });
});

describe('the move handle of a point annotation', () => {
    beforeEach(() => {
        // happy-dom has no pointer capture, and the map is not rendered: the map coordinate of a pointer is its client position
        Object.assign(HTMLElement.prototype, { setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false });
        vi.spyOn(map, 'getEventCoordinate').mockImplementation(e => [e.clientX, e.clientY]);
    });
    afterEach(() => {
        delete HTMLElement.prototype.setPointerCapture;
        delete HTMLElement.prototype.releasePointerCapture;
        delete HTMLElement.prototype.hasPointerCapture;
    });

    const drag = (dx, dy) => {
        const handle = button(popups()[0], 'move');
        const pointer = (type, x, y) => handle.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, button: 0, bubbles: true, cancelable: true }));
        pointer('pointerdown', 0, 0);
        pointer('pointermove', dx, dy);
        pointer('pointerup', dx, dy);
    };

    it('moves the point, and its one popup, with its buttons, shows its new coordinates', () => {
        const [point] = importSaved(SAVED_POINT);
        control.markSaved();
        expect(control.isDirty()).toBe(false);
        const from = point.getGeometry().getCoordinates();
        const to = fromLonLat([31.14, -23.94]);
        drag(to[0] - from[0], to[1] - from[1]);
        expect(point.getGeometry().getCoordinates()).toEqual(to);
        expect(popups()).toHaveLength(1);
        expect(popups()[0].textContent).toContain('-23.940000, 31.140000');
        for (const action of ['move', 'edit', 'copy', 'delete']) expect(button(popups()[0], action)).not.toBeNull();
        expect(control.isDirty()).toBe(true);
    });

    it('in edit mode, Ctrl+Z puts the point back; outside it, the move is not on the undo stack', () => {
        const [point] = importSaved(SAVED_POINT);
        const from = point.getGeometry().getCoordinates();
        drag(500, 0);
        expect(control.undoStack.undo()).toBeFalsy();

        control.enableEditMode(map);
        drag(500, 0);
        expect(point.getGeometry().getCoordinates()).toEqual([from[0] + 1000, from[1]]);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
        expect(point.getGeometry().getCoordinates()).toEqual([from[0] + 500, from[1]]);
        expect(popups()).toHaveLength(1);
        control.disableEditMode();
    });
});

describe('coordinates typed in the dialog of a point', () => {
    it('move the point and its popup, and the map is centred on it when it is out of view', () => {
        const [point] = importSaved(SAVED_POINT);
        map.setSize([800, 600]);
        map.getView().setCenter(point.getGeometry().getCoordinates());
        map.getView().setZoom(15);
        const animate = vi.spyOn(map.getView(), 'animate').mockImplementation(() => {});
        control.openPropertiesDialog(point);
        dialogs.at(-1).onSave({ name: '', description: '', stroke: '#ffc107', groupId: '', coordinates: [9.25, 45.5] });
        expect(point.getGeometry().getCoordinates()).toEqual(fromLonLat([9.25, 45.5]));
        expect(popups()).toHaveLength(1);
        expect(button(popups()[0], 'copy').title).toBe('Copy coordinates: 45.500000, 9.250000');
        expect(animate).toHaveBeenCalledWith(expect.objectContaining({ center: fromLonLat([9.25, 45.5]) }));
    });

    it('leave the view where it is for a point that stays in view, and are undone by Ctrl+Z in edit mode', () => {
        const [point] = importSaved(SAVED_POINT);
        const from = point.getGeometry().getCoordinates();
        map.setSize([800, 600]);
        map.getView().setCenter(from);
        map.getView().setZoom(10);
        const animate = vi.spyOn(map.getView(), 'animate').mockImplementation(() => {});
        control.enableEditMode(map);
        control.openPropertiesDialog(point);
        dialogs.at(-1).onSave({ name: '', description: '', stroke: '#ffc107', groupId: '', coordinates: [31.14, -23.94] });
        expect(animate).not.toHaveBeenCalled();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
        expect(point.getGeometry().getCoordinates()).toEqual(from);
        control.disableEditMode();
    });
});

describe('the photos of a measurement in its dialog', () => {
    const host = { dataset: { thumbUrl: () => '' }, measurementPath: 'a/b_measurements.geojson', readOnly: false };

    function controlWith(getPhotoHost) {
        control.setMap(null);
        dialogs = [];
        control = new MeasureControls({
            openDialog: (component, props) => {
            let answer;
            const handle = new Promise(resolve => { answer = resolve; });
            dialogs.push({ ...props, component, answer });
            return Object.assign(handle, { close: vi.fn() });
        },
            getPhotoHost
        });
        control.setMap(map);
    }

    it('are offered with the dataset and the file of the host, the id and the photos of the measurement, and its WGS84 geometry', () => {
        controlWith(() => host);
        const [point] = importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, id: 'p1', photos: [{ path: 'a.jpg', source: 'dataset' }] } });
        control.openPropertiesDialog(point);
        const { photoContext } = dialogs.at(-1);
        expect(photoContext).toMatchObject({ dataset: host.dataset, measurementPath: 'a/b_measurements.geojson', readOnly: false, itemId: 'p1', photos: [{ path: 'a.jpg', source: 'dataset' }] });
        expect(photoContext.geometry.type).toBe('Point');
        expect(photoContext.geometry.coordinates[0]).toBeCloseTo(31.136198, 6);
        expect(photoContext.geometry.coordinates[1]).toBeCloseTo(-23.939526, 6);
    });

    it('are not offered by a host that has none', () => {
        const [point] = importSaved(SAVED_POINT);
        control.openPropertiesDialog(point);
        expect(dialogs.at(-1).photoContext).toBeNull();
    });

    it('are saved with the measurement: the saved photos are on its feature and in its GeoJSON', () => {
        controlWith(() => host);
        const [point] = importSaved(SAVED_POINT);
        control.openPropertiesDialog(point);
        const photos = [{ path: 'a.jpg', source: 'upload', caption: 'x' }];
        dialogs.at(-1).onSave({ name: '', description: '', stroke: '#ffc107', groupId: '', photos });
        expect(point.get('photos')).toEqual(photos);
        expect(control.exportToGeoJSON('').features[0].properties.photos).toEqual(photos);
    });
});

// A user who cannot write the dataset (a visitor or a reader of a public dataset) gets the copy button only: moving,
// editing or deleting a saved annotation is for whoever may write it, and the popups follow when the permissions come
describe('the popup of a point for a user who cannot write the dataset', () => {
    it('has the copy button only, and the four buttons once the user may write', () => {
        let writable = false;
        control.canEdit = () => writable;
        importSaved(SAVED_POINT);
        const [popup] = popups();
        expect(['move', 'edit', 'delete'].map(action => button(popup, action))).toEqual([null, null, null]);
        expect(button(popup, 'copy')).not.toBeNull();

        writable = true;
        control.refreshLabels();
        expect(popups()).toHaveLength(1);
        expect(['move', 'edit', 'copy', 'delete'].every(action => button(popups()[0], action))).toBe(true);
    });

    it('opens no dialog from a popup without its edit button', () => {
        control.canEdit = () => false;
        importSaved(SAVED_POINT);
        popups()[0].querySelectorAll('button').forEach(b => b.click());
        expect(dialogs).toHaveLength(0);
    });
});

// The elevation of a point is read from the georasters the host offers, where the point is placed or moved, and it is
// kept on the point only while the answer is still the one the point asks for
describe('the elevation of a point annotation', () => {
    // A degree square around the saved point; the model answers with the longitude of the question, so a value says where it was read
    const footprint = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[31, -24], [32, -24], [32, -23], [31, -23], [31, -24]]] } };
    const DSM = { path: 'dsm.tif', entry: { polygon_geom: footprint, properties: { projection: EPSG_32632_WKT } } };
    let dataset;
    /** The answers the model has not given yet, oldest first */
    let waiting;

    function withElevation({ sources = [DSM], fail = false, hold = false } = {}) {
        control.setMap(null);
        dialogs = [];
        waiting = [];
        dataset = {
            getRasterValueInfo: vi.fn(async () => ({ bandCount: 1, dataType: 'Float32' })),
            getRasterPointValueAt: vi.fn(async (path, lon) => {
                if (hold) await new Promise(resolve => waiting.push(resolve));
                if (fail) throw new Error('500');
                return { value: lon };
            })
        };
        control = new MeasureControls({
            openDialog: (component, props) => {
                let answer;
                const handle = new Promise(resolve => { answer = resolve; });
                dialogs.push({ ...props, component, answer });
                return Object.assign(handle, { close: vi.fn() });
            },
            getDataset: () => dataset,
            getElevationSources: () => sources,
            getReferenceRaster: () => DSM
        });
        control.setMap(map);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    }
    const withStoredElevation = () => importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, elevation: 999, elevationRaster: 'old.tif' } })[0];
    const moveTo = (point, lon, lat) => point.getGeometry().setCoordinates(fromLonLat([lon, lat]));
    const dialogProps = { name: '', description: '', stroke: '#ffc107', groupId: '' };

    // However a point gets to its new place, its old elevation goes at once and the one of the new place is read
    const sites = {
        'the move handle of its popup': point => {
            const from = point.getGeometry().getCoordinates();
            moveTo(point, 31.5, -23.5);
            control.pointMoved(point, from);
        },
        'the end of a drag in edit mode': point => {
            moveTo(point, 31.5, -23.5);
            control.enableEditMode(map);
            control.modifyInteraction.dispatchEvent(new ModifyEvent('modifyend', new Collection([point]), /** @type {any} */ ({})));
        },
        'the end of a move of the whole feature': point => {
            moveTo(point, 31.5, -23.5);
            control.enableEditMode(map);
            control.translateInteraction.dispatchEvent(new TranslateEvent('translateend', new Collection([point]), [0, 0], [0, 0], undefined));
        },
        'coordinates typed in its dialog': point => {
            control.openPropertiesDialog(point);
            dialogs.at(-1).onSave({ ...dialogProps, coordinates: [31.5, -23.5] });
        }
    };

    it.each(Object.keys(sites))('is read again from %s: the old one goes at once, the new one comes with its raster', async name => {
        withElevation();
        const point = withStoredElevation();
        sites[name](point);
        expect(point.get('elevation')).toBeUndefined();
        expect(point.get('elevationRaster')).toBeUndefined();
        await vi.waitFor(() => expect(point.get('elevation')).toBe(31.5));
        expect(point.get('elevationRaster')).toBe('dsm.tif');
        if (control.isEditMode) control.disableEditMode();
    });

    it('is read again from the place an undo puts the point back at', async () => {
        withElevation();
        const point = withStoredElevation();
        control.enableEditMode(map);
        control.saveToUndoStack(point);
        moveTo(point, 31.5, -23.5);
        control.undo();
        expect(point.get('elevation')).toBeUndefined();
        await vi.waitFor(() => expect(point.get('elevation')).toBeCloseTo(31.136198, 6));
        control.disableEditMode();
    });

    describe('of a point just placed', () => {
        const place = async (lon = 31.5, lat = -23.5) => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            control.btnPoint.click();
            const feature = new Feature(new Point(fromLonLat([lon, lat])));
            control.source.addFeature(feature);
            control.draw.dispatchEvent({ type: 'drawend', feature });
            vi.advanceTimersByTime(20);
            vi.useRealTimers();
            return feature;
        };

        it('is the value of the model at the point, and the dialog is open before the answer comes', async () => {
            withElevation({ hold: true });
            const point = await place();
            expect(dialogs.at(-1)).toMatchObject({ isNew: true, feature: point });
            expect(point.get('elevation')).toBeUndefined();
            await vi.waitFor(() => expect(waiting).toHaveLength(1));
            waiting.shift()();
            await vi.waitFor(() => expect(point.get('elevation')).toBe(31.5));
            expect(point.get('elevationRaster')).toBe('dsm.tif');
        });

        it.each([
            ['no elevation model that holds it', { sources: [] }],
            ['a request that fails', { fail: true }]
        ])('leaves the point placed, with its dialog open and no elevation, for %s', async (_, options) => {
            withElevation(options);
            const point = await place();
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(control.source.hasFeature(point)).toBe(true);
            expect(dialogs.at(-1)).toMatchObject({ isNew: true, feature: point });
            expect(point.get('elevation')).toBeUndefined();
        });

        it('is dropped when the point was discarded before the answer came', async () => {
            withElevation({ hold: true });
            const point = await place();
            await vi.waitFor(() => expect(waiting).toHaveLength(1));
            dialogs.at(-1).onDiscard();
            waiting.shift()();
            await new Promise(resolve => setTimeout(resolve, 5));
            expect(point.get('elevation')).toBeUndefined();
        });
    });

    it('is stored, and the measurements are unsaved again, when the answer comes after Save', async () => {
        withElevation({ hold: true });
        const [point] = importSaved(SAVED_POINT);
        const from = point.getGeometry().getCoordinates();
        moveTo(point, 31.5, -23.5);
        control.pointMoved(point, from);
        // The user saves the map as it is: the point has no elevation yet
        control.markSaved();
        expect(control.isDirty()).toBe(false);
        await vi.waitFor(() => expect(waiting).toHaveLength(1));
        waiting.shift()();
        await vi.waitFor(() => expect(point.get('elevation')).toBe(31.5));
        expect(control.isDirty()).toBe(true);
    });

    it('is dropped when the answer comes after the map was left', async () => {
        withElevation({ hold: true });
        const [point] = importSaved(SAVED_POINT);
        const from = point.getGeometry().getCoordinates();
        moveTo(point, 31.5, -23.5);
        control.pointMoved(point, from);
        await vi.waitFor(() => expect(waiting).toHaveLength(1));
        control.setMap(null);
        waiting.shift()();
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(point.get('elevation')).toBeUndefined();
    });

    describe('in the dialog of a saved point', () => {
        it('is given the CRS of the reference raster and a way to read the elevation, and opening and cancelling it changes nothing', async () => {
            withElevation();
            const [point] = importSaved(SAVED_POINT);
            control.markSaved();
            control.openPropertiesDialog(point);
            const { survey } = dialogs.at(-1);
            expect(survey.referenceWkt).toBe(EPSG_32632_WKT);
            expect(await survey.readElevation([31.5, -23.5])).toEqual({ elevation: 31.5, raster: 'dsm.tif' });
            expect(point.get('elevation')).toBeUndefined();
            expect(control.isDirty()).toBe(false);
        });

        it('is stored by Save, with the raster, and marks the measurements as changed', () => {
            withElevation();
            const [point] = importSaved(SAVED_POINT);
            control.markSaved();
            control.openPropertiesDialog(point);
            dialogs.at(-1).onSave({ ...dialogProps, elevation: 12.5, elevationRaster: 'dsm.tif' });
            expect(point.get('elevation')).toBe(12.5);
            expect(point.get('elevationRaster')).toBe('dsm.tif');
            expect(control.isDirty()).toBe(true);
        });

        it('has no reference raster for a map that has none, and is not given to a line', () => {
            withElevation();
            control.getReferenceRaster = () => null;
            const [point, line] = importSaved(SAVED_POINT, LINE);
            control.openPropertiesDialog(point);
            expect(dialogs.at(-1).survey.referenceWkt).toBeNull();
            control.openPropertiesDialog(line);
            expect(dialogs.at(-1).survey).toBeNull();
        });
    });

    it('is not kept, and asks nothing, when a file names a raster outside the dataset', () => {
        withElevation();
        const [point] = importSaved({ ...SAVED_POINT, properties: { ...SAVED_POINT.properties, elevation: 3, elevationRaster: '../other/dsm.tif' } });
        expect(point.get('elevationRaster')).toBeUndefined();
        expect(dataset.getRasterValueInfo).not.toHaveBeenCalled();
        expect(dataset.getRasterPointValueAt).not.toHaveBeenCalled();
    });
});
