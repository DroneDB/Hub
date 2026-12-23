import { describe, it, expect } from 'vitest';
import { PerspectiveCamera } from 'three';
import { ArcballControls } from 'three/examples/jsm/controls/ArcballControls.js';
import { setArcballDrag } from './leftDrag';

describe('the mouse drags of the ArcballControls (3D model, free 3D viewer)', () => {
    const drags = controls => ({
        left: controls.getOpFromAction(0, null), ctrlLeft: controls.getOpFromAction(0, 'CTRL'), right: controls.getOpFromAction(2, null), middle: controls.getOpFromAction(1, null)
    });

    it('follow the preference, back and forth, and keep the other buttons', () => {
        const controls = new ArcballControls(new PerspectiveCamera(), null);
        const rotates = { left: 'ROTATE', ctrlLeft: 'PAN', right: 'PAN', middle: 'ZOOM' };
        setArcballDrag(controls, 'pan');
        expect(drags(controls)).toEqual({ left: 'PAN', ctrlLeft: 'ROTATE', right: 'ROTATE', middle: 'ZOOM' });
        setArcballDrag(controls, 'rotate');
        expect(drags(controls)).toEqual(rotates);
    });
});
