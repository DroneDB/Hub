import { describe, it, expect, vi } from 'vitest';
import { releaseSparkStatics } from './sparkStatics';

const texture = () => ({ isTexture: true, dispose: vi.fn() });
const geometry = () => ({ isBufferGeometry: true, dispose: vi.fn() });
const material = () => ({ isMaterial: true, dispose: vi.fn() });
const quad = () => ({ material: material(), render: vi.fn(), dispose: vi.fn() });

describe('releaseSparkStatics', () => {
    it('disposes the textures, geometries, materials and full-screen quads that the classes of Spark keep in static fields', () => {
        class Splats { }
        Splats.empty = texture();
        Splats.shape = geometry();
        class Reader { }
        Reader.fullScreenQuad = quad();
        Reader.program = material();
        const Spark = { Splats, Reader };

        releaseSparkStatics(Spark);

        expect(Splats.empty.dispose).toHaveBeenCalledTimes(1);
        expect(Splats.shape.dispose).toHaveBeenCalledTimes(1);
        expect(Reader.program.dispose).toHaveBeenCalledTimes(1);
        // The quad frees the geometry that every quad of three.js shares, and the material it was last drawn with
        expect(Reader.fullScreenQuad.dispose).toHaveBeenCalledTimes(1);
        expect(Reader.fullScreenQuad.material.dispose).toHaveBeenCalledTimes(1);
    });

    it('leaves alone what is not a GPU resource, what is not a class, and what a class holds besides', () => {
        const counter = { dispose: vi.fn(), count: 0 };
        class Holder { }
        Holder.value = counter;
        Holder.size = 4096;
        Holder.programs = new WeakMap();
        Holder.nothing = null;
        const namespace = { dyno: { empty: texture() }, version: '2.4.0', Holder };

        expect(() => releaseSparkStatics(namespace)).not.toThrow();

        expect(counter.dispose).not.toHaveBeenCalled();
        expect(namespace.dyno.empty.dispose).not.toHaveBeenCalled();
    });

    it('does nothing for a Spark that is not there', () => {
        expect(() => releaseSparkStatics(undefined)).not.toThrow();
        expect(() => releaseSparkStatics({})).not.toThrow();
    });
});
