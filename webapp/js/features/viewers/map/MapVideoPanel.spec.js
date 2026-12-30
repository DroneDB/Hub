/**
 * The player of a video on the map with its flight track: the drone and the values at the time of the video, what it says
 * while there is no track, the slider where the browser cannot play the file, and how it is closed. The track is read
 * through the composable, the builds through the BuildManager; OpenLayers keeps the marker in an overlay.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { reactive } from 'vue';
import { fromLonLat } from 'ol/proj';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import { forgetVideoTracks } from '@/libs/map/videoTrackStore';
import { POINT_DOCUMENT, trackDocument } from '@/libs/map/videoTrack.fixtures';

vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true),
        acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), onFilesAdded: vi.fn()
    }
}));
const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
const { default: BuildManager } = await import('@/libs/build/buildManager');
const { default: MapVideoPanel } = await import('./MapVideoPanel.vue');
const { default: VideoDroneMarker } = await import('./VideoDroneMarker.vue');

const URI = 'ddb+unsafe://localhost/acme/site/flights/clip.mp4';
const ARTIFACTS = [{ role: 'video.track', url: '/orgs/acme/ds/site/build/h/video/track.geojson' }];
const video = (extra = {}) => reactive({
    path: URI,
    entry: {
        path: 'flights/clip.mp4', hash: 'h', type: ddb.entry.type.GEOVIDEO, properties: {},
        point_geom: { type: 'Point', coordinates: [9, 45, 100] }, artifacts: ARTIFACTS, ...extra
    }
});

/** A map that keeps the overlays it is given */
function fakeMap() {
    const overlays = [];
    const target = document.createElement('div');
    target.tabIndex = -1;
    document.body.appendChild(target);
    return {
        overlays,
        addOverlay: overlay => overlays.push(overlay),
        removeOverlay: overlay => overlays.splice(overlays.indexOf(overlay), 1),
        getTargetElement: () => target
    };
}

/** The dataset of the video: its track is `document` (null: it cannot be read; a promise: it is still being read) */
function datasetOf(document = trackDocument([0, 1, 2, 10, 11], { properties: { relAlt: [50, 60, 70, 80, 90], gimbalPitch: [-30, -40, -50, -60, -70] } })) {
    return {
        org: 'acme', ds: 'site', baseApi: '/orgs/acme/ds/site',
        Entry: () => ({ readArtifactJson: vi.fn(async () => document) }),
        listOne: vi.fn(async () => ({ path: 'flights/clip.mp4', buildStatus: 'notBuilt' })),
        downloadWithCheck: vi.fn()
    };
}

let wrapper;
let map;
let play;
let pause;
async function open(props = {}) {
    map = fakeMap();
    wrapper = mount(MapVideoPanel, { props: { map, dataset: datasetOf(), file: video(), ...props }, attachTo: document.body, global: { plugins: [PrimeVue] } });
    await flushPromises();
    return wrapper;
}

const videoEl = () => wrapper.find('video').element;
/** The video is at this time */
async function at(seconds) {
    videoEl().currentTime = seconds;
    videoEl().dispatchEvent(new Event('seeked'));
    await flushPromises();
}
/** Where the drone is on the map, null while it is not shown */
const drone = () => map.overlays[0]?.getPosition() ?? null;
const droneLon = () => drone()?.[0];
const droneShape = () => map.overlays[0].getElement().firstElementChild;
const lonOf = t => fromLonLat([9 + t * 0.0001, 45])[0];
const values = () => Object.fromEntries(wrapper.findAll('dt').map(term => [term.text(), term.element.nextElementSibling.textContent.trim()]));
const stateText = () => wrapper.find('.video-panel-state').exists() ? wrapper.find('.video-panel-state').text() : '';
const press = (key, target = document.body) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

beforeEach(() => {
    // The session of the dataset says whether the download buttons show
    setActivePinia(createPinia());
    BuildManager.cleanup();
    forgetVideoTracks();
    taskMonitor.getTasks.mockReturnValue([]);
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

describe('MapVideoPanel with a track', () => {
    it('plays the file and shows the drone and its values at the time of the video', async () => {
        await open();
        expect(videoEl().getAttribute('src')).toBe('/orgs/acme/ds/site/download/flights/clip.mp4?inline=1');
        expect(play).toHaveBeenCalled();
        await at(1.5);
        expect(droneLon()).toBeCloseTo(lonOf(1.5), 4);
        expect(values()).toEqual({ Altitude: '65.0 m above take-off', Speed: expect.stringMatching(/km\/h$/), 'Gimbal pitch': '-45.0\u00B0' });
    });

    it('turns the marker as the camera looked, and shows a dot where no direction is known', async () => {
        await open({ dataset: datasetOf(trackDocument([0, 1, 2], { properties: { gimbalYaw: [90, 90, 90] } })) });
        await at(1);
        expect(droneShape().style.transform).toContain('rotate(90deg)');
        expect(droneShape().tagName).toBe('IMG');
        wrapper.unmount();
        forgetVideoTracks();
        await open({ dataset: datasetOf(POINT_DOCUMENT) });
        expect(droneShape().tagName).toBe('SPAN');
    });

    it('follows the frames the browser draws where it says when, and stops asking when it goes', async () => {
        let draw;
        HTMLVideoElement.prototype.requestVideoFrameCallback = callback => { draw = callback; return 7; };
        HTMLVideoElement.prototype.cancelVideoFrameCallback = vi.fn();
        try {
            await open();
            draw(0, { mediaTime: 2 });
            await flushPromises();
            expect(droneLon()).toBeCloseTo(lonOf(2), 4);
            wrapper.unmount();
            wrapper = null;
            expect(HTMLVideoElement.prototype.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
        } finally {
            delete HTMLVideoElement.prototype.requestVideoFrameCallback;
            delete HTMLVideoElement.prototype.cancelVideoFrameCallback;
        }
    });

    it('follows the slower event of the player elsewhere', async () => {
        await open();
        videoEl().currentTime = 1;
        videoEl().dispatchEvent(new Event('timeupdate'));
        await flushPromises();
        expect(droneLon()).toBeCloseTo(lonOf(1), 4);
    });

    it('shows no drone and no value in a gap, and none well after the flight', async () => {
        await open();
        for (const seconds of [6, 15]) {
            await at(seconds);
            expect(drone()).toBeNull();
            expect(values()).toEqual({});
        }
        await at(13);
        expect(droneLon()).toBeCloseTo(lonOf(11), 4);
    });

    it('seeks to the sample of the track nearest to a place of the map, and starts where it was opened at', async () => {
        await open({ startAt: 2 });
        expect(videoEl().currentTime).toBe(2);
        expect(wrapper.vm.seekToPosition([9 + 10 * 0.0001, 45.0001])).toBe(true);
        expect(videoEl().currentTime).toBe(10);
    });

    it('keeps the drone at the start and offers no seek when the times are not those of the video', async () => {
        await open({ dataset: datasetOf(trackDocument([0, 1], { properties: { timeMapped: false } })) });
        await at(1);
        expect(stateText()).toBe('The flight track cannot be matched to the video');
        expect(droneLon()).toBeCloseTo(lonOf(0), 4);
        expect(values()).toEqual({});
        expect(wrapper.vm.seekToPosition([9.0001, 45])).toBe(false);
    });

    it('has a still drone and no slider for a track of one position', async () => {
        vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
        await open({ dataset: datasetOf(POINT_DOCUMENT), file: video({ properties: { videoCodec: 'hevc' } }) });
        expect(droneLon()).toBeCloseTo(lonOf(0), 4);
        expect(wrapper.find('input[type="range"]').exists()).toBe(false);
    });
});

describe('MapVideoPanel without a track', () => {
    const unbuilt = buildStatus => video({ artifacts: undefined, buildStatus });

    it.each([
        ['its build waits', 'queued', 'The flight track is being prepared'],
        ['its build failed', 'failed', 'The flight track is not available']
    ])('plays the video while %s, with the drone at the start', async (_, buildStatus, text) => {
        const dataset = datasetOf();
        dataset.listOne.mockResolvedValue({ path: 'flights/clip.mp4', buildStatus });
        await open({ dataset, file: unbuilt(buildStatus) });
        expect(play).toHaveBeenCalled();
        expect(stateText()).toBe(text);
        expect(droneLon()).toBeCloseTo(lonOf(0), 4);
    });

    it('says the track is not available when it cannot be read', async () => {
        await open({ dataset: datasetOf(null) });
        expect(stateText()).toBe('The flight track is not available');
    });

    it('takes the track when its build ends, with the same video', async () => {
        const dataset = datasetOf();
        dataset.listOne.mockResolvedValueOnce({ path: 'flights/clip.mp4', buildStatus: 'building' });
        await open({ dataset, file: unbuilt('building') });
        const player = videoEl();
        const task = state => {
            taskMonitor.getTasks.mockReturnValue([{ taskId: 't', toolId: 'build', path: 'flights/clip.mp4', state, createdAt: '2026-11-01T10:00:00Z' }]);
            taskMonitor.on.mock.calls.filter(([event]) => event === 'tasksUpdated').at(-1)[1]({ dataset });
        };
        task('Processing');
        dataset.listOne.mockResolvedValue({ path: 'flights/clip.mp4', artifacts: ARTIFACTS });
        task('Succeeded');
        await flushPromises();

        expect(stateText()).toBe('');
        await at(1);
        expect(values().Altitude).toBe('60.0 m above take-off');
        expect(videoEl()).toBe(player);
    });
});

describe('MapVideoPanel with a video the browser cannot play', () => {
    const slider = () => wrapper.find('input[type="range"]');

    it('says so for HEVC, with the download, and moves the drone with a slider', async () => {
        vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
        await open({ file: video({ properties: { videoCodec: 'hevc' } }) });
        expect(wrapper.find('.video-error-text').text()).toBe('This browser cannot play HEVC; download the file to watch it.');
        expect(wrapper.find('.video-error-download').exists()).toBe(true);
        expect(videoEl().getAttribute('src')).toBeNull();
        expect(slider().attributes('aria-label')).toBe('Time in the flight');
        expect([slider().attributes('min'), slider().attributes('max')]).toEqual(['0', '11']);
        await slider().setValue('10');
        expect(droneLon()).toBeCloseTo(lonOf(10), 4);
        expect(values().Altitude).toBe('80.0 m above take-off');
        // A click on the track moves the slider
        wrapper.vm.seekToPosition([9.0002, 45]);
        await flushPromises();
        expect(slider().element.value).toBe('2');
    });

    it('says nothing of a download where a share link hides the download buttons', async () => {
        vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: true, expiresAt: null } } });
        await open({ file: video({ properties: { videoCodec: 'hevc' } }) });
        expect(wrapper.find('.video-error-text').text()).toBe('This browser cannot play HEVC.');
        expect(wrapper.find('.video-error-download').exists()).toBe(false);
        expect(slider().exists()).toBe(true);
    });

    it('does the same when the player raises an error', async () => {
        await open();
        Object.defineProperty(videoEl(), 'error', { value: { code: 4 }, configurable: true });
        videoEl().dispatchEvent(new Event('error'));
        await flushPromises();
        expect(wrapper.find('.video-error-text').text()).toContain('not supported');
        expect(slider().exists()).toBe(true);
    });
});

describe('MapVideoPanel after an error', () => {
    const fail = async code => {
        Object.defineProperty(videoEl(), 'error', { value: { code }, configurable: true });
        videoEl().dispatchEvent(new Event('error'));
        await flushPromises();
    };
    const again = () => wrapper.findAll('button').find(button => button.text() === 'Try again');

    it.each([
        ['its button', () => again().trigger('click')],
        ['Play of the map', () => wrapper.vm.play()]
    ])('loads the video again after a network error with %s, and goes on where it was', async (_, retry) => {
        await open();
        await at(2);
        await fail(2);
        expect(videoEl().getAttribute('src')).toBeNull();
        play.mockClear();
        videoEl().currentTime = 0;

        await retry();
        await flushPromises();
        expect(wrapper.find('.video-error').exists()).toBe(false);
        expect(videoEl().getAttribute('src')).toContain('clip.mp4');
        expect(videoEl().currentTime).toBe(2);
        expect(play).toHaveBeenCalledTimes(1);
    });

    describe('with a flight that starts late', () => {
        const LATE = trackDocument([7.7, 9, 11]);
        const slider = () => wrapper.find('input[type="range"]');

        it.each([
            ['where it failed, before the flight', 2, () => {}, 2],
            ['its start, when it failed before it loaded', null, () => {}, 0],
            ['where the player was going to when it failed', 2, () => {}, 5, () => { videoEl().currentTime = 5; }],
            ['where the user moved the slider', 2, () => slider().setValue('9'), 9],
            ['where the user clicked the track', 2, () => wrapper.vm.seekToPosition([9 + 11 * 0.0001, 45]), 11]
        ])('goes on from %s', async (_, playedTo, act, expected, beforeError = () => {}) => {
            await open({ dataset: datasetOf(LATE) });
            if (playedTo !== null) await at(playedTo);
            beforeError();
            await fail(2);
            expect(slider().element.value).toBe('7.7');
            await act();
            await again().trigger('click');
            await flushPromises();
            expect(videoEl().currentTime).toBe(expected);
        });

        it('goes on from where it failed when the track arrives after the error', async () => {
            let answer;
            await open({ dataset: datasetOf(new Promise(resolve => { answer = resolve; })) });
            await at(2);
            await fail(2);
            answer(LATE);
            await flushPromises();
            expect(slider().element.value).toBe('7.7');
            await again().trigger('click');
            await flushPromises();
            expect(videoEl().currentTime).toBe(2);
        });
    });

    it('reads a track that could not be read again with the video', async () => {
        const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(trackDocument([0, 1, 2]));
        await open({ dataset: { ...datasetOf(), Entry: () => ({ readArtifactJson: read }) } });
        await at(1);
        await fail(2);
        expect(stateText()).toBe('The flight track is not available');

        await again().trigger('click');
        await flushPromises();
        expect(stateText()).toBe('');
        expect(droneLon()).toBeCloseTo(lonOf(1), 4);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('offers no second try for a file the browser cannot play', async () => {
        await open();
        await fail(4);
        expect(again()).toBeUndefined();
    });
});

// The map takes the marker, not what stands for it in the window: Vue adds what comes later (the slider of a track that is
// read) before it
it('keeps the place of the drone marker in the window when the map takes the marker', async () => {
    await open();
    expect(wrapper.findComponent(VideoDroneMarker).element.parentElement).toBe(wrapper.find('.video-panel-body').element);
    expect(droneShape()).toBeTruthy();
});

describe('the window of MapVideoPanel', () => {
    const dialog = () => wrapper.find('[role="dialog"]').element;
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top });

    /** In a map at (200, 100) of 1000 x 600, which the test can resize */
    async function openIn(classes = 'map-container') {
        const box = { now: rect(200, 100, 1000, 600) };
        const container = document.body.appendChild(document.createElement('div'));
        container.className = classes;
        container.getBoundingClientRect = () => box.now;
        let resized;
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { this.callback = callback; }
            observe(element) { if (element === container) resized = () => this.callback([]); }
            disconnect() {}
        });
        vi.stubGlobal('innerHeight', 800);
        map = fakeMap();
        wrapper = mount(MapVideoPanel, {
            props: { map, dataset: datasetOf(), file: video() }, attachTo: container, global: { plugins: [PrimeVue], stubs: { transition: false } }
        });
        await flushPromises();
        return next => { box.now = next; resized(); };
    }
    afterEach(() => vi.unstubAllGlobals());

    it('opens at the bottom left of the map and stays there when the map changes size, until it is dragged', async () => {
        const resize = await openIn();
        // 64 px for the buttons on the left and at the bottom
        expect(dialog().style).toMatchObject({ position: 'fixed', left: '264px', bottom: '164px' });
        resize(rect(300, 100, 900, 500));
        expect(dialog().style).toMatchObject({ left: '364px', bottom: '264px' });

        dialog().getBoundingClientRect = () => rect(364, 236, 500, 300);
        wrapper.find('[data-pc-section="header"]').element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 400, clientY: 250 }));
        expect(dialog().style).toMatchObject({ top: '236px', bottom: 'auto' });
        resize(rect(0, 100, 1200, 600));
        expect(dialog().style.left).toBe('364px');
    });

    it('takes the bottom of a narrow map over its whole width', async () => {
        await openIn('map-container is-narrow');
        expect(dialog().style).toMatchObject({ left: '200px', bottom: '100px', width: '1000px' });
    });
});

describe('closing MapVideoPanel', () => {
    it('asks to close with its button and with Escape', async () => {
        await open();
        await wrapper.find('button[aria-label="Close"]').trigger('click');
        press('Escape');
        expect(wrapper.emitted('close')).toHaveLength(2);
    });

    it('leaves Escape to a tool of the map and to a field elsewhere on the page', async () => {
        await open({ toolHasEscape: () => true });
        press('Escape');
        await wrapper.setProps({ toolHasEscape: () => false });
        const field = document.body.appendChild(document.createElement('input'));
        press('Escape', field);
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it('stops the video and takes the drone off the map when it goes', async () => {
        await open();
        const element = videoEl();
        wrapper.unmount();
        wrapper = null;
        expect(pause).toHaveBeenCalled();
        expect(element.getAttribute('src')).toBeNull();
        expect(map.overlays).toEqual([]);
    });
});
