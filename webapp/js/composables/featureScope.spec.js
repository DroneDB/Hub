import { describe, it, expect, vi } from 'vitest';
import { ref, nextTick, toRaw } from 'vue';
import { mount } from '@vue/test-utils';
import { h } from 'vue';
import { createFeatureScope } from './featureScope';

describe('createFeatureScope', () => {
    it('keeps state on the scope, reads/writes externals, exports refs and bound methods', async () => {
        const external = ref(1);
        const onChange = vi.fn();
        const api = createFeatureScope({
            data: () => ({ count: 0 }),
            computed: { double() { return this.count * 2; } },
            watch: { count(v) { onChange(v); } },
            methods: {
                bump() { this.count += this.step; this.shared += 1; }
            },
            externals: { step: () => 5, shared: external }
        });
        api.bump();
        expect(api.count.value).toBe(5);
        expect(api.double.value).toBe(10);
        expect(external.value).toBe(2);
        api.count.value = 7; // host writes through the ref
        await nextTick();
        expect(onChange).toHaveBeenLastCalledWith(7);
    });

    it('reads each scope\'s own externals and computed values through accessors that no scope owns', () => {
        // An accessor made for one scope stays in the hidden class V8 shares between scopes of the same shape, and kept
        // the first scope and its component (a closed viewer) reachable for the life of the page
        const make = (step, shared) => createFeatureScope({
            data: () => ({ count: 0 }),
            computed: { double() { return this.count * 2; } },
            methods: { bump() { this.count += this.step; this.shared += 1; }, scope() { return this; } },
            externals: { step: () => step, shared }
        });
        const one = make(1, ref(10));
        const two = make(2, ref(20));
        one.bump();
        two.bump();
        expect([one.count.value, one.double.value, two.count.value, two.double.value]).toEqual([1, 2, 2, 4]);
        expect([toRaw(one.scope()).shared, toRaw(two.scope()).shared]).toEqual([11, 21]);

        const accessor = (api, name) => Object.getOwnPropertyDescriptor(toRaw(api.scope()), name);
        for (const name of ['step', 'shared', 'double']) {
            expect(accessor(one, name).get).toBe(accessor(two, name).get);
            expect(accessor(one, name).set).toBe(accessor(two, name).set);
        }
        expect(accessor(one, 'step').set).toBeUndefined();
        expect(accessor(one, 'double').set).toBeUndefined();
    });

    it('runs the teardown when the owning component unmounts', () => {
        const teardown = vi.fn();
        const wrapper = mount({ setup() { createFeatureScope({ beforeUnmount: teardown }); return () => h('div'); } });
        wrapper.unmount();
        expect(teardown).toHaveBeenCalledOnce();
    });
});
