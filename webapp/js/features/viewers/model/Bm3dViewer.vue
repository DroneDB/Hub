<template>
    <ModelViewerShell v-model:error="error" v-model:settings-open="showSettings" :settings="settings" :loading="loading"
                      :loaded="loaded" :has-texture="modelInfo.hasTexture" :notice="recovery.notice.value" @reset="resetSettings" @home="goHome">
        <canvas ref="canvas" />
    </ModelViewerShell>
</template>

<script setup>
/**
 * Bm3dViewer - a bm3d (.bm3d) multiresolution model: the bm3d-viewer package streams the nodes
 * the view needs by range requests and decodes them in a worker (served from /wasm/bm3d/), on
 * the npm build of three.js and the scene of modelStage.
 *
 * When the browser takes the WebGL context away (it ran out of graphics memory) the nodes the viewer
 * put on the GPU are gone, and its record of them says they are there: the model is disposed and made
 * again on the same renderer when the context is back, one level of detail lower (useDetailRecovery).
 * The scene, the camera and the lighting are the stage's and stay as they were.
 */
import { ref, reactive, onMounted, onBeforeUnmount } from 'vue';
import ModelViewerShell from './ModelViewerShell.vue';
import { createModelStage } from './modelStage';
import { useChoicePreference } from '@/composables/usePreference';
import { useViewerSettings } from '@/composables/useViewerSettings';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { rangeFetch } from '@/libs/http/rangeRequests';
import { targetErrorOf } from './detailPresets';
import { useDetailRecovery } from './useDetailRecovery';

defineOptions({ name: 'Bm3dViewer' });

// The worker and the decoder (webpack copies them from the package): a worker must come from the
// page's origin
const DECODER_PATH = '/wasm/bm3d/';

// How long (ms) a node that arrives fades in, instead of appearing at once
const FADE_MS = 300;

const props = defineProps({
    /** The model entry the route names (its build lists the bm3d model) */
    entry: { type: Object, required: true },
    dataset: { type: Object, required: true }
});

const { settings, resetSettings } = useViewerSettings(PREF.MODEL_LIGHTING, PREF_DEFAULTS[PREF.MODEL_LIGHTING]);

// How fine the model is drawn (Preferences > Viewers): a stored value that is not a choice is the default
const detail = useChoicePreference(PREF.MODEL_DETAIL);
// The detail in effect: the preference, or the level a loss of the context has reduced it to (for this viewer only,
// the preference is not changed). A change of either sets it on the open viewer
const recovery = useDetailRecovery({ preference: detail, apply: () => applyDetail() });

const canvas = ref(null);
const loading = ref(true);
const error = ref('');
const loaded = ref(false);
const showSettings = ref(false);
const modelInfo = reactive({ hasTexture: false, hasColors: false, hasNormals: false });

// Not reactive
let stage = null;
let model = null;
// The viewer's own function, once its module is loaded
let setTargetError = null;
// What a model of this page is made from, to make it again
let Bm3dObject = null;
let modelUrl = '';
// The model has been opened (its index is read): before that it holds nothing on the GPU
let modelOpen = false;
// The model was let go because the context was lost: it is made again when the context is back
let remake = false;
let disposed = false;
let shapeFramed = false;

/**
 * A node has arrived. Once node 0 is there, its principal axes tell a flat model (one quad, a planar
 * drawing), which the stage then frames face-on: the camera of Home on +z sees a model in a plane
 * that holds the z axis along that plane, as a blank canvas.
 */
function onNodeArrived() {
    if (shapeFramed) return;
    const shape = model?.computePrincipalAxes();
    if (!shape) return;
    shapeFramed = true;
    stage.frameShape(shape);
}

/**
 * Reads what the model has from the material the viewer made for it (a map for a texture, vertex
 * colours, a lit material for normals) and, for a model with normals but no texture, shades it
 * like the Nexus viewer does: with the material of the stage, which the lighting settings drive.
 * The model is opened without a material of the Hub, so the viewer keeps drawing the cutouts of
 * its textures (it sets the alpha test on the model's material once a texture with an alpha has
 * arrived); the stage's material is only for a model without texture, which has nothing to cut out.
 */
function chooseMaterial() {
    const made = model.material;
    modelInfo.hasTexture = !!made.map;
    modelInfo.hasColors = !!made.vertexColors;
    modelInfo.hasNormals = !!made.isMeshLambertMaterial;
    if (modelInfo.hasTexture || !modelInfo.hasNormals) return;
    stage.material.vertexColors = modelInfo.hasColors;
    stage.setMaterialColor(modelInfo.hasColors ? 0xffffff : 0xaaaaaa);
    model.material = stage.material;
}

/**
 * Puts the detail in effect in force (the preference, or the level a loss of the context reduced it to): the viewer
 * keeps the target error in the context of the renderer, and asks for the nodes of a new one on its next frame.
 * Does nothing before the stage exists (the detail is read when it is created) and after the page has gone.
 */
function applyDetail() {
    if (disposed || !stage || !setTargetError) return;
    setTargetError(stage.renderer.getContext(), targetErrorOf(recovery.level.value));
}

async function loadBm3d() {
    // three.js and the viewer only load with the page of a model
    const THREE = await import(/* webpackChunkName: "three" */ 'three');
    const { ArcballControls } = await import(/* webpackChunkName: "three" */ 'three/examples/jsm/controls/ArcballControls.js');
    const viewer = await import(/* webpackChunkName: "model-bm3d" */ 'bm3d-viewer');
    Bm3dObject = viewer.Bm3dObject;
    if (disposed) return;
    setTargetError = viewer.setTargetError;

    modelUrl = props.dataset.Entry(props.entry).getModelArtifact();
    stage = createModelStage({
        THREE, ArcballControls, canvas: canvas.value, settings,
        onContextLost: contextLost,
        onContextRestored: contextRestored
    });
    // Before the model exists, so its first view already asks for the nodes of this detail. The value
    // is the latest one: a change while the page was loading did nothing, as there was no stage
    applyDetail();
    openModel();
    stage.start();
}

/** Makes the model and puts it in the scene. */
function openModel() {
    modelOpen = false;
    const object = new Bm3dObject(modelUrl, opened => {
        // Not the model of the page any more (a model that was made again)
        if (opened !== model) return;
        modelOpen = true;
        stage.frameModel(opened, opened.geometry.boundingSphere);
        chooseMaterial();
        loaded.value = true;
        recovery.opened();
    }, onNodeArrived, stage.renderer, undefined, {
        decoderPath: DECODER_PATH,
        fade: FADE_MS,
        // Its ranges past the HTTP cache, as every range the Hub reads (libs/http/rangeRequests)
        fetch: rangeFetch,
        // A model that cannot be opened is the viewer's error; a node that cannot be read (the
        // view lacks a piece, the rest still shows) is only logged
        onError: (e, node) => {
            if (node === undefined) error.value = `The 3D model cannot be opened: ${e.message}`;
            else console.error(`3D model node ${node}:`, e);
        }
    });
    model = object;
    stage.scene.add(object);
}

/** Takes the model out of the scene and frees what it holds on the GPU (the viewer's record of it included). */
function closeModel() {
    if (!model) return;
    stage.scene.remove(model);
    model.dispose();
    model = null;
    modelOpen = false;
}

/**
 * The context is gone: what the model put on the GPU went with it, and the viewer's record of it says it is
 * still there. The model is let go now, while its calls on the lost context are ignored (after the restore
 * the same calls would be errors, one per node): it frees its nodes and stops its requests, and is made again
 * when the context is back. A model that has not been opened has nothing on the GPU, and goes on.
 */
function contextLost() {
    if (disposed || !stage) return;
    recovery.lost();
    if (!modelOpen) return;
    closeModel();
    // Lost at the lowest detail: no more attempts
    remake = recovery.state.value !== 'failed';
}

/**
 * The context is back (three.js has made its own state again): the model is made again, at the lower detail.
 * The camera, the lighting and the scene are the stage's, and are not touched.
 */
function contextRestored() {
    if (disposed || !stage || !recovery.restored()) return;
    if (remake) {
        remake = false;
        openModel();
    } else {
        // The model that was opening goes on, at the lower detail
        recovery.opened();
    }
}

// Home (the button, and the keys Home, H and 0): the camera back to the framing of the model
function goHome() {
    stage?.resetView();
}

onMounted(async () => {
    try {
        await loadBm3d();
    } catch (e) {
        error.value = e.message;
    } finally {
        loading.value = false;
    }
});

// Stop the render loop, free the nodes on the GPU and release the WebGL context with the page
onBeforeUnmount(() => {
    disposed = true;
    model?.dispose();
    stage?.dispose();
});
</script>

<style scoped>
canvas {
    display: flex;
    width: 100%;
    height: 100%;
}
</style>
