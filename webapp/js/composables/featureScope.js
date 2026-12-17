// @ts-check
/**
 * createFeatureScope - turns a mixin-shaped feature definition into a composable.
 *
 * The feature's state, methods, computed values and watchers live on their own reactive
 * scope object (`this` inside the methods), not on the host component, and everything
 * the feature needs from outside is declared in `externals`. Teardown runs when the
 * owning component unmounts.
 *
 *   export function useContourLines(ctx) {
 *       return createFeatureScope({
 *           data: () => ({ contourDialogVisible: false }),
 *           methods: { openContourDialog() { ... this.dataset ... } },
 *           externals: { dataset: ctx.dataset, showAlert: () => ctx.showAlert }
 *       });
 *   }
 *
 * `externals`: name -> a ref (read and written through) or a getter function.
 * Returns refs for every public (not `_`-prefixed) state key and computed value, plus the
 * public methods, ready to spread into setup()'s return.
 */
import { reactive, toRef, toRaw, computed, watch, isRef, getCurrentInstance, onMounted, onBeforeUnmount } from 'vue';

// The externals and computed values of a scope are its properties through accessors shared by every scope (one per name
// and kind), which read the scope's own source here. An accessor made for one scope stays in the hidden class V8 shares
// between the scopes of the same shape (its descriptors outlive that scope), and it kept the first scope, and the
// component it was made in (a closed map viewer with its map and canvases), reachable for the life of the page.
/** @type {WeakMap<object, Record<string, any>>} */
const SOURCES = new WeakMap();
/** @type {Record<'ref' | 'getter' | 'computed', Map<string, PropertyDescriptor>>} */
const ACCESSORS = { ref: new Map(), getter: new Map(), computed: new Map() };

/**
 * The source of the property `name` of a scope (`scope` is the scope or its reactive proxy)
 * @param {object} scope
 * @param {string} name
 */
const sourceOf = (scope, name) => /** @type {Record<string, any>} */ (SOURCES.get(toRaw(scope)))[name];

/**
 * The accessor of `name` that every scope shares: a ref is read and written through, a getter function is called, a
 * computed value is read.
 * @param {'ref' | 'getter' | 'computed'} kind
 * @param {string} name
 * @returns {PropertyDescriptor}
 */
function sharedAccessor(kind, name) {
    let accessor = ACCESSORS[kind].get(name);
    if (!accessor) {
        accessor = kind === 'ref'
            ? { get() { return sourceOf(this, name).value; }, set(value) { sourceOf(this, name).value = value; } }
            : kind === 'getter'
                ? { get() { return sourceOf(this, name).call(this); } }
                : { get() { return sourceOf(this, name).value; } };
        Object.assign(accessor, { enumerable: false, configurable: true });
        ACCESSORS[kind].set(name, accessor);
    }
    return accessor;
}

/**
 * @param {object} def
 * @param {() => Record<string, any>} [def.data]
 * @param {Record<string, Function>} [def.methods]
 * @param {Record<string, Function>} [def.computed]
 * @param {Record<string, Function>} [def.watch]
 * @param {Record<string, import('vue').Ref<any>|(() => any)>} [def.externals]
 * @param {Function} [def.mounted]
 * @param {Function} [def.beforeUnmount]
 * @returns {Record<string, any>}
 */
export function createFeatureScope({ data = () => ({}), methods = {}, computed: computedDefs = {}, watch: watchDefs = {}, externals = {}, mounted, beforeUnmount }) {
    const state = data();
    const target = { ...state };
    /** @type {Record<string, any>} */
    const sources = {};
    SOURCES.set(target, sources);
    for (const [name, source] of Object.entries(externals)) {
        sources[name] = source;
        Object.defineProperty(target, name, sharedAccessor(isRef(source) ? 'ref' : 'getter', name));
    }
    Object.assign(target, methods);
    const self = reactive(target);

    /** @type {Record<string, any>} */
    const exported = {};
    // `_`-prefixed members are the feature's own (and Vue does not expose them from setup)
    const isPublic = key => !key.startsWith('_');
    for (const key of Object.keys(state).filter(isPublic)) exported[key] = toRef(self, key);
    for (const [name, fn] of Object.entries(computedDefs)) {
        const value = computed(() => fn.call(self));
        sources[name] = value;
        Object.defineProperty(target, name, sharedAccessor('computed', name));
        exported[name] = value;
    }
    for (const name of Object.keys(methods).filter(isPublic)) exported[name] = (...args) => self[name](...args);
    for (const [key, handler] of Object.entries(watchDefs)) watch(() => self[key], (...args) => handler.apply(self, args));

    if (getCurrentInstance()) {
        if (mounted) onMounted(() => mounted.call(self));
        if (beforeUnmount) onBeforeUnmount(() => beforeUnmount.call(self));
    }
    return exported;
}
