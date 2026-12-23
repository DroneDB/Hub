<template>
    <div class="pg-source mb-3">
        <div class="pg-source-head">
            <strong :id="`${uid}-title`">Source</strong>
            <span class="pg-source-label muted" :title="sourceLabel">{{ sourceLabel }}</span>
            <Button size="small" severity="secondary" icon="fa-regular fa-folder-open" label="Choose folder"
                    data-test="source-choose" @click="pickerOpen = true" />
            <Button v-if="!isRoot" size="small" severity="secondary" label="Whole dataset" data-test="source-root"
                    @click="$emit('choose', [''])" />
        </div>

        <div v-if="!defaultsKnown && loading" role="status" class="muted" data-test="source-loading">
            <i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> Reading the files...
        </div>
        <MessageBox v-if="error" severity="error" class="mb-2" data-test="source-error">
            The files could not be listed: {{ error }}
            <Button size="small" severity="secondary" label="Try again" class="ms-2" data-test="source-retry" @click="refresh" />
        </MessageBox>

        <template v-if="defaultsKnown">
            <ul class="pg-source-list" :aria-labelledby="`${uid}-title`">
                <li v-if="hasSourceTick" class="pg-source-row" :style="{ '--depth': 0 }">
                    <div class="pg-source-item">
                        <span class="pg-source-toggle" />
                        <input :id="`${uid}-all`" type="checkbox" class="pg-source-tick" :checked="sourceState === 'on'"
                               :indeterminate="sourceState === 'partial'" data-test="source-all" @change="tickSource">
                        <label :for="`${uid}-all`" class="pg-source-name">Everything</label>
                    </div>
                </li>
                <li v-for="row in rows" :key="row.key" class="pg-source-row" :style="{ '--depth': row.depth }">
                    <span v-if="row.note" class="pg-source-note muted">{{ row.note }}</span>
                    <div v-else class="pg-source-item" data-test="source-row" :data-path="row.item.path">
                        <button v-if="row.opens" type="button" class="btn-reset pg-source-toggle" :aria-expanded="row.open"
                                :aria-label="`Show the content of ${row.name}`" @click="toggle(row.item.path)">
                            <i class="fa-solid" :class="row.open ? 'fa-angle-down' : 'fa-angle-right'" aria-hidden="true" />
                        </button>
                        <span v-else class="pg-source-toggle" />
                        <input :id="row.id" type="checkbox" class="pg-source-tick" :checked="row.state === 'on'"
                               :indeterminate="row.state === 'partial'" :disabled="row.state === 'not-sent'"
                               :aria-describedby="row.reason ? `${row.id}-reason` : undefined"
                               @change="tick(row.item.path, $event)">
                        <label :for="row.id" class="pg-source-name" :title="row.item.path">{{ row.name }}</label>
                        <span class="pg-source-facts muted">{{ row.facts }}</span>
                        <Select v-if="row.offersUse" :model-value="usedAs[row.item.path] || null" :options="useAsChoices"
                                size="small" show-clear placeholder="Use as" class="pg-source-use"
                                :aria-label="`Use ${row.name} as`"
                                @update:model-value="name => $emit('use-as', row.item, name || '')" />
                        <small v-if="row.reason" :id="`${row.id}-reason`" class="pg-source-reason muted">{{ row.reason }}</small>
                        <small v-if="useErrors[row.item.path]" class="pg-source-reason error-text" role="alert">{{ useErrors[row.item.path] }}</small>
                    </div>
                </li>
            </ul>

            <p class="pg-source-totals" role="status" data-test="source-totals">
                {{ totalsText }}
                <span v-if="loading" class="muted">Updating...</span>
            </p>
            <MessageBox v-for="warning in shownWarnings" :key="warning.code" severity="warn" class="mb-2" data-test="source-warning">
                {{ warning.text }}
            </MessageBox>
            <MessageBox v-if="nothingToSend" severity="warn" class="mb-2" data-test="source-empty">
                There are no files to send. Tick an item or choose another folder.
            </MessageBox>
        </template>

        <FolderPicker v-if="pickerOpen" :dataset="dataset" mode="folder" title="Select source folder" @close="onFolderChosen" />
    </div>
</template>

<script>
/**
 * The source of a photogrammetry run: what will be sent, listed by the Registry, with a tick on each item. A folder
 * opens to show its level. The window that holds it gets `change` with { paths, exclude }, or null while there is
 * nothing to start. The window makes a new one for another source.
 */
import { useId } from 'vue';
import Button from 'primevue/button';
import Select from 'primevue/select';
import MessageBox from '@/components/MessageBox.vue';
import FolderPicker from '@/components/FolderPicker.vue';
import { useLatestRequest } from '@/composables/useLatestRequest';
import { useTimerGroup } from '@/composables/useTimers';
import { countOf, formatBytes } from '@/libs/format';
import {
    createSelection, isListed, isSent, setSourceTick, setTick, sourceTickOf, tickStateOf, withDefaults, withOutput
} from '@/libs/photogrammetry/sourceSelection';
import { isOptionFile } from '@/libs/photogrammetry/optionFiles';

// How long the output folder stays unchanged before the list is asked for again: it is typed
const OUTPUT_SETTLE_MS = 300;

const requestKey = (paths, exclude, nodeId) => JSON.stringify([paths, [...exclude].sort(), nodeId]);

export default {
    components: { Button, Select, MessageBox, FolderPicker },

    props: {
        dataset: { type: Object, required: true },
        // The paths the run starts from ('' is the dataset)
        sources: { type: /** @type {import('vue').PropType<string[]>} */ (Array), required: true },
        nodeId: { type: String, default: null },
        // The output folder of the run, '' when the results go to a new dataset
        outputFolder: { type: String, default: '' },
        // The options a JSON file can be the value of, the one each file is used as, and why a file could not be read
        useAsChoices: { type: Array, default: () => [] },
        usedAs: { type: Object, default: () => ({}) },
        useErrors: { type: Object, default: () => ({}) }
    },

    emits: ['change', 'choose', 'use-as'],

    setup() {
        // Not rendered: the key of the request that the list shows, or waits for
        const asked = { key: '' };
        return { uid: useId(), lookup: useLatestRequest(), later: useTimerGroup(), asked };
    },

    data() {
        return {
            selection: createSelection(this.sources),
            // The first answer gives what the engine leaves out: the list and the ticks start with it
            defaultsKnown: false,
            top: { items: [], more: 0 },
            // The levels of the opened folders, by path: { items, more, loading, error }
            levels: {},
            opened: {},
            // The items of the last answer, and the request it answered, or that failed
            answered: { items: [], key: '' },
            totals: null,
            maxImages: null,
            warnings: [],
            loading: false,
            error: '',
            settledOutput: this.outputFolder,
            pickerOpen: false
        };
    },

    computed: {
        isRoot() {
            return this.sources.length === 1 && this.sources[0] === '';
        },
        sourceLabel() {
            if (this.isRoot) return 'Whole dataset';
            return this.sources.length === 1 ? this.sources[0] : countOf(this.sources.length, 'selected item');
        },
        effective() {
            return withOutput(this.selection, this.outputFolder);
        },
        // What the ticks show: an output folder that is not in the dataset leaves nothing out
        shown() {
            const { output } = this.effective;
            const items = [...this.answered.items, ...Object.values(this.levels).flatMap(level => level.items)];
            return output && isListed(output, items) ? this.effective : this.selection;
        },
        // The Registry refuses a run with no file. The last answer says it, until the next one
        nothingToSend() {
            return !this.effective.paths.length || (!this.error && this.totals?.files === 0);
        },
        // What the run is started with; null with nothing to send, and until the Registry answered for these ticks and
        // this output folder. A request that failed does not stop the run
        submission() {
            const { paths, exclude } = this.effective;
            const isAnswered = this.defaultsKnown && this.answered.key === requestKey(paths, exclude, this.nodeId);
            return isAnswered && !this.nothingToSend ? { paths, exclude } : null;
        },
        // One tick for the whole source; a list of one item has the tick of that item
        hasSourceTick() {
            return this.top.items.length > 1;
        },
        sourceState() {
            return sourceTickOf(this.sources, this.shown);
        },
        // A path that decides for the items of the top level that are not listed: the folder they are in, or one of them
        unlistedPath() {
            if (this.sources.length === 1) return this.sources[0];
            const listed = new Set(this.top.items.map(item => item.path));
            return this.sources.find(path => !listed.has(path)) ?? '';
        },
        // What the list is asked for: before the first answer, the source alone
        request() {
            if (!this.defaultsKnown) return { paths: this.selection.paths, exclude: null, nodeId: this.nodeId };
            const { paths, exclude } = withOutput(this.selection, this.settledOutput);
            return { paths, exclude, nodeId: this.nodeId };
        },
        wanted() {
            const { paths, exclude, nodeId } = this.request;
            return requestKey(paths, exclude || [], nodeId);
        },
        rows() {
            const rows = [];
            const walk = (level, depth, owner) => {
                for (const item of level.items) {
                    const isFolder = item.type === 'folder';
                    const open = isFolder && !!this.opened[item.path];
                    const sent = item.type !== 'dataset' && item.state !== 'not-sent';
                    const state = sent ? tickStateOf(this.shown, item.path) : 'not-sent';
                    const name = depth === 0 && this.sources.length > 1 ? item.path : item.name;
                    rows.push({
                        key: item.path, id: `${this.uid}-${rows.length}`, item, depth, state, open,
                        opens: isFolder && !!item.hasChildren,
                        name: isFolder ? `${name}/` : name,
                        facts: this.factsOf(item),
                        reason: item.reason?.text || (item.path === this.effective.output ? 'Output folder of this run' : ''),
                        offersUse: item.type === 'file' && this.useAsChoices.length > 0 && isOptionFile(item.path)
                            && (state === 'on' || !!this.usedAs[item.path])
                    });
                    if (!open) continue;
                    const inner = this.levels[item.path];
                    if (inner?.loading) rows.push({ key: `${item.path}//loading`, depth: depth + 1, note: 'Reading the files...' });
                    else if (inner?.error) rows.push({ key: `${item.path}//error`, depth: depth + 1, note: `The folder could not be listed: ${inner.error}` });
                    else if (inner) walk(inner, depth + 1, item.path);
                }
                if (level.more > 0) {
                    const fate = isSent(this.shown, owner) ? 'sent' : 'not sent';
                    rows.push({ key: `${owner}//more`, depth, note: `${countOf(level.more, 'more item')} not listed here: ${fate}.` });
                }
            };
            walk(this.top, 0, this.unlistedPath);
            return rows;
        },
        totalsText() {
            if (this.nothingToSend || !this.totals) return 'Nothing will be sent.';
            const { files, images, size } = this.totals;
            const sent = `Sending ${countOf(files, 'file')}, ${countOf(images, 'image')}, ${formatBytes(size)}.`;
            return this.maxImages ? `${sent} The node takes up to ${countOf(this.maxImages, 'image')}.` : sent;
        },
        shownWarnings() {
            return this.nothingToSend ? [] : this.warnings;
        }
    },

    watch: {
        wanted(key) {
            if (key !== this.asked.key) this.refresh();
        },
        outputFolder(folder) {
            this.later.clear();
            this.later(() => { this.settledOutput = folder; }, OUTPUT_SETTLE_MS);
        },
        submission: {
            immediate: true,
            handler(value) { this.$emit('change', value); }
        }
    },

    created() {
        this.refresh();
    },

    beforeUnmount() {
        this.lookup.cancel();
    },

    methods: {
        async refresh() {
            const { paths, exclude, nodeId } = this.request;
            const key = this.wanted;
            this.asked.key = key;
            this.error = '';
            // The Registry refuses a source with no path: there is nothing to ask
            if (!paths.length) {
                this.lookup.cancel();
                this.loading = false;
                return;
            }
            this.loading = true;
            const result = await this.lookup.run(signal => this.dataset.previewPhotogrammetry({ paths, exclude, folder: null, nodeId }, { signal }));
            // A later request replaced this one
            if (!result) return;
            this.loading = false;
            if (result.error) {
                this.error = result.error.message || 'the request failed.';
                this.answered.key = key;
                return;
            }
            const answer = result.answer;
            this.answered = { items: answer.items || [], key };
            this.totals = answer.totals;
            this.maxImages = answer.maxImages;
            this.warnings = answer.warnings || [];
            if (this.defaultsKnown) return;
            const defaults = answer.exclude || [];
            // The answer is the one of its defaults: nothing to ask again unless the window leaves out more
            this.asked.key = this.answered.key = requestKey(paths, defaults, nodeId);
            this.selection = withDefaults(this.selection, defaults);
            this.top = { items: answer.items || [], more: answer.moreItems || 0 };
            this.settledOutput = this.outputFolder;
            this.defaultsKnown = true;
        },

        tick(path, event) {
            this.selection = setTick(this.selection, path, /** @type {HTMLInputElement} */ (event.target).checked, this.outputFolder);
        },

        tickSource(event) {
            this.selection = setSourceTick(this.selection, /** @type {HTMLInputElement} */ (event.target).checked);
        },

        async toggle(path) {
            this.opened[path] = !this.opened[path];
            const level = this.levels[path];
            if (!this.opened[path] || (level && !level.error)) return;
            this.levels[path] = { items: [], more: 0, loading: true, error: '' };
            try {
                // What a folder holds does not depend on the ticks: it is listed from the source, with nothing left out
                const answer = await this.dataset.previewPhotogrammetry({ paths: this.selection.sources, exclude: [], folder: path, nodeId: this.nodeId });
                this.levels[path] = { items: answer.items || [], more: answer.moreItems || 0, loading: false, error: '' };
            } catch (e) {
                this.levels[path] = { items: [], more: 0, loading: false, error: e.message || 'the request failed.' };
            }
        },

        factsOf(item) {
            if (item.type === 'dataset') return '';
            if (item.type !== 'folder') return formatBytes(item.size);
            return `${countOf(item.files, 'file')}, ${countOf(item.images, 'image')}, ${formatBytes(item.size)}`;
        },

        onFolderChosen(result) {
            this.pickerOpen = false;
            if (result) this.$emit('choose', [result.path]);
        }
    }
};
</script>

<style scoped>
.pg-source-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.25rem;
}

.pg-source-label {
    flex: 1 1 6rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

/* A list of its own height: the window around it keeps one place for the options of the node */
.pg-source-list {
    list-style: none;
    margin: 0;
    padding: 0.25rem 0;
    max-height: 14rem;
    overflow-y: auto;
    border: 1px solid var(--ddb-border);
    border-radius: 6px;
}

.pg-source-row {
    padding: 0.15rem 0.5rem 0.15rem calc(0.5rem + var(--depth) * 1.25rem);
}

.pg-source-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 0.5rem;
}

.pg-source-toggle {
    flex: none;
    width: 1.25rem;
    text-align: center;
}

.pg-source-tick {
    flex: none;
    accent-color: var(--ddb-primary);
}

.pg-source-name {
    flex: 1 1 8rem;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
}

.pg-source-facts {
    font-size: 0.85rem;
}

/* The reason and the error of a file are on their own line, under its name */
.pg-source-reason {
    flex: 1 0 100%;
    padding-left: 3.25rem;
}

.pg-source-use {
    width: 8rem;
}

.pg-source-totals {
    margin: 0.25rem 0 0.5rem;
    font-size: 0.9rem;
}

.muted {
    color: var(--ddb-text-muted);
}

.error-text {
    color: var(--ddb-danger);
}
</style>
