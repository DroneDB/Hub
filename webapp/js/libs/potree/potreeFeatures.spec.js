/**
 * The vendored potree.js asks a WebGL context made for the purpose what the graphics can do (Potree.Features: the
 * shaders for interpolation, splats and eye-dome lighting). It kept that context and its canvas in a variable of the
 * bundle, so the point cloud viewer left one WebGL context and one canvas alive for the life of the page after it
 * closed. The answers are now worked out once, and the context is lost and dropped at once.
 * The bundle runs here with stand-ins for its globals; the probe's canvas answers with a stand-in WebGL context.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import { readSource } from '@/specs/cssSource';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

const source = readSource(__dirname, '../../../public/potree/build/potree/potree.js');

/** A WebGL context that has the extensions named, records its calls and can be lost (WEBGL_lose_context) */
function standInContext(extensions) {
    const lost = vi.fn();
    const calls = vi.fn();
    const gl = {
        VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, HIGH_FLOAT: 3, MEDIUM_FLOAT: 4, MAX_VARYING_VECTORS: 5,
        getShaderPrecisionFormat: () => { calls('getShaderPrecisionFormat'); return { precision: 23 }; },
        getParameter: () => { calls('getParameter'); return 15; },
        getExtension: name => {
            calls('getExtension', name);
            if (name === 'WEBGL_lose_context') return { loseContext: lost };
            return extensions.includes(name) ? {} : null;
        }
    };
    return { gl, lost, calls };
}

/**
 * Runs the bundle once. Every canvas it asks a WebGL context of gets the stand-in context (the probe of Features is the
 * only one while the bundle loads); `probes` are WeakRefs to those canvases.
 */
function loadPotree(extensions) {
    const context = standInContext(extensions);
    const probes = [];
    const createElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
        const element = createElement(tag, options);
        if (String(tag).toLowerCase() === 'canvas') {
            const own = element.getContext.bind(element);
            element.getContext = (kind, attributes) => {
                if (kind !== 'webgl' && kind !== 'experimental-webgl') return own(kind, attributes);
                probes.push(new WeakRef(element));
                return context.gl;
            };
        }
        return element;
    });
    const chain = new Proxy(function () {}, {
        get: (t, key) => (key === Symbol.toPrimitive ? () => '' : chain), apply: () => chain, construct: () => chain
    });
    const Potree = {};
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
        new Function('exports', 'module', 'Potree', 'proj4', '$', 'jQuery', source)(
            Potree, {}, Potree, Object.assign(() => ({}), { defs() {} }), chain, Object.assign(() => ({}), { fn: { extend() {} } })
        );
    } finally {
        spy.mockRestore();
        vi.mocked(console.log).mockRestore();
    }
    return { Potree, probes, ...context };
}

const FULL = ['EXT_frag_depth', 'OES_texture_float'];

describe('Potree.Features of the vendored potree.js', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('loses the WebGL context it asked as soon as it has its answers', () => {
        const { Potree, probes, lost } = loadPotree(FULL);
        expect(probes).toHaveLength(1);
        expect(lost).toHaveBeenCalledTimes(1);
        expect(Potree.Features.precision).toBe('highp');
    });

    it('answers from what it found, without asking the context again', () => {
        const { Potree, calls } = loadPotree(FULL);
        const asked = calls.mock.calls.length;
        expect(Potree.Features.SHADER_EDL.isSupported()).toBe(true);
        expect(Potree.Features.SHADER_SPLATS.isSupported()).toBe(true);
        expect(Potree.Features.SHADER_INTERPOLATION.isSupported()).toBe(true);
        expect(calls.mock.calls.length).toBe(asked);
    });

    it('says what a browser without float textures cannot do: no eye-dome lighting, no splats, interpolation still', () => {
        const { Potree } = loadPotree(['EXT_frag_depth']);
        expect(Potree.Features.SHADER_EDL.isSupported()).toBeFalsy();
        expect(Potree.Features.SHADER_SPLATS.isSupported()).toBeFalsy();
        expect(Potree.Features.SHADER_INTERPOLATION.isSupported()).toBeTruthy();
    });

    it('keeps nothing of the canvas it asked: it is collected while Potree stays loaded', async () => {
        const { Potree, probes } = loadPotree(FULL);
        for (let i = 0; i < 5 && probes[0].deref(); i++) {
            await new Promise(resolve => setImmediate(resolve));
            gc();
        }
        expect(probes[0].deref()).toBeUndefined();
        // Potree itself is still there (and with it every function of the bundle)
        expect(typeof Potree.Features.SHADER_EDL.isSupported).toBe('function');
    });
});
