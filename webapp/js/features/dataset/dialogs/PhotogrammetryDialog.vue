<template>
    <!-- The form dialog size below the wide breakpoint; from it the wide size, the fields and the options side by side
. The window is 90vh high from sm up (css below): the options list takes the free height -->
    <Window id="photogrammetry" modal title="Run Photogrammetry (NodeODX)" fixed-position
            :size-class="wideScreen && optionsListShown ? 'dialog-wide' : 'dialog-xl'" :busy="submitting" @close="$emit('close')">
        <!-- The window is high (and, on a wide screen, two columns) only for the list of the node's options -->
        <div class="pg-layout" :class="{ 'with-options': optionsListShown }">
            <div class="pg-fields">
                <!-- What the run takes from the dataset. Another source is another list -->
                <PhotogrammetryDialogSource v-if="ready" :key="sources.join('\n')" :dataset="dataset" :sources="sources"
                                            :node-id="form.nodeId" :output-folder="form.createNewDataset ? '' : form.destPath"
                                            :use-as-choices="useAsChoices" :used-as="usedAs" :use-errors="useErrors"
                                            @change="source = $event" @choose="sources = $event" @use-as="useFileAs" />

                <!-- Processing node: dropdown when several are offered, details for a single one. The rows of the operator's
                     nodes read as they always did; once the organization or the user has nodes of their own, each row says where
                     it comes from and what state it is in, and a row that cannot be used is not selectable -->
                <div class="mb-3">
                    <label id="photogrammetry-processing-node-label" for="photogrammetry-processing-node" class="d-block mb-1"><strong>Processing node</strong></label>
                    <Select v-if="nodes.length > 1" v-model="form.nodeId" input-id="photogrammetry-processing-node" aria-labelledby="photogrammetry-processing-node-label"
                            :options="nodes" option-label="label" option-value="value" :option-disabled="nodeNotSubmittable"
                            placeholder="No node can be used yet" class="w-100" @change="onNodeChanged">
                        <template v-if="nodesDecorated" #option="{ option }">
                            <ProcessingNodeLine :title="option.title" :badge="option.badge" :host="option.host" :state="option.state" :insecure="option.insecure" :show-reason="false" />
                        </template>
                    </Select>
                    <div v-else-if="nodes.length === 1 && !nodesDecorated" class="pg-node-details">
                        <div><strong>{{ nodes[0].title }}</strong></div>
                        <div class="muted">ID: {{ nodes[0].id }}</div>
                    </div>
                    <div v-if="nodesDecorated && (nodes.length === 1 || selectedNode)" class="pg-node-details mt-2" data-test="selected-node">
                        <ProcessingNodeLine :title="(selectedNode || nodes[0]).title" :badge="(selectedNode || nodes[0]).badge"
                                            :host="(selectedNode || nodes[0]).host" :state="(selectedNode || nodes[0]).state"
                                            :insecure="(selectedNode || nodes[0]).insecure" />
                    </div>

                    <!-- The rows with something to do: the token of the user for a shared node, in every state (add it, or test,
                         replace or remove the stored one), and a Test for an organization node that is not verified. A row that
                         cannot be used waits here for the action that fixes it -->
                    <ul v-if="actionNodes.length" class="pg-node-actions" data-test="node-actions">
                        <li v-for="node in actionNodes" :key="node.id" data-test="node-action-row" :data-node="node.id">
                            <div class="pg-node-action-main">
                                <ProcessingNodeLine :title="node.title" :badge="node.badge" :host="node.host" :state="node.state" :insecure="node.insecure" />
                                <MessageBox v-if="nodeTestResults[node.id]" :severity="nodeTestResults[node.id].severity" class="mt-1" role="status"
                                            data-test="node-test-result">
                                    {{ nodeTestResults[node.id].text }}
                                </MessageBox>
                            </div>
                            <Button v-if="node.source === 'shared'" size="small" severity="secondary" icon="fa-solid fa-key" data-test="node-token-action"
                                    :label="tokenActionLabel(node)" @click="openTokenDialog(node)" />
                            <Button v-else size="small" severity="secondary" icon="fa-solid fa-heart-pulse" label="Test" data-test="node-test-action"
                                    :aria-label="`Test ${node.title}`" :loading="testingNodeId === node.id" :disabled="!!testingNodeId" @click="testOrgNode(node)" />
                        </li>
                    </ul>
                </div>

                <!-- Node status (populated by "Check Node") -->
                <div v-if="nodeStatus" class="mb-3">
                    <MessageBox :severity="nodeStatus.reachable ? 'success' : 'error'">
                        <template v-if="nodeStatus.reachable">
                            Node reachable - {{ nodeLoadText(nodeStatus) }}.<span v-if="nodeStatus.engine">
                                Engine: {{ [nodeStatus.engine, nodeStatus.engineVersion].filter(Boolean).join(' ') }}.</span>
                        </template>
                        <template v-else>
                            Node unreachable: {{ nodeStatus.errorMessage }}
                        </template>
                    </MessageBox>
                </div>
                <div class="mb-3">
                    <label for="photogrammetry-task-name" class="d-block mb-1"><strong>Task name</strong> <span class="muted">(optional)</span></label>
                    <InputText id="photogrammetry-task-name" v-model="form.name" class="w-100" placeholder="Auto-generated" />
                </div>
                <!-- Processing profile -->
                <div class="mb-3">
                    <label id="photogrammetry-processing-profile-label" for="photogrammetry-processing-profile" class="d-block mb-1"><strong>Processing profile</strong></label>
                    <Select v-model="form.preset" input-id="photogrammetry-processing-profile" aria-labelledby="photogrammetry-processing-profile-label"
                            :options="odmPresetOptions" option-label="label" option-value="id"
                            class="w-100" />
                    <small class="d-block muted mt-1">{{ selectedPreset.description }}</small>
                </div>
            </div>

            <div class="pg-options">
                <!-- Options editor (non-custom presets) -->
                <template v-if="form.preset !== 'custom'">
                    <OdxOptionsEditor v-if="availableOdmOptions.length > 0"
                                      ref="odmEditor"
                                      v-model="customOptions"
                                      :available-options="availableOdmOptions"
                                      :preset-options="selectedPreset.options" class="mb-3" />
                    <div v-if="customOptions.length > 0" class="mb-3 pg-preset-tags">
                        <strong class="d-block mb-1">Customized options ({{ customOptions.length }})</strong>
                        <div class="d-flex flex-wrap gap-1">
                            <button v-for="opt in customOptions" :key="opt.name" type="button"
                                    class="btn-reset pg-option-chip pg-option-chip-clickable"
                                    title="Go to this option"
                                    @click="scrollToPresetOption(opt.name)">
                                {{ opt.name }}: {{ opt.value }}
                            </button>
                        </div>
                    </div>
                </template>

                <!-- Custom JSON (only when Custom preset is selected) -->
                <div v-if="form.preset === 'custom'" class="mb-2">
                    <label for="photogrammetry-options" class="d-block mb-1"><strong>Options</strong> <span class="muted">(JSON array)</span></label>
                    <Textarea id="photogrammetry-options" v-model="form.optionsText" class="w-100" rows="5"
                              placeholder="[{&quot;name&quot;:&quot;fast-orthophoto&quot;,&quot;value&quot;:true},{&quot;name&quot;:&quot;dsm&quot;,&quot;value&quot;:true}]" />
                </div>
                <small v-if="form.preset !== 'custom' && optionsLoadFailed" class="muted d-block mb-3 pg-options-unavailable">
                    The options of this node could not be loaded, so the options of the profile cannot be changed.
                </small>
                <small v-if="optionsError" class="error-text">{{ optionsError }}</small>
            </div>

            <div class="pg-output">
                <!-- Output destination -->
                <div class="mb-3">
                    <Checkbox v-model="form.createNewDataset" :binary="true"
                              input-id="pg-create-new-dataset" />
                    <label for="pg-create-new-dataset" class="d-inline-block ms-2"><strong>Create new dataset for results</strong></label>
                    <small class="d-block muted mt-1">If unchecked, results are extracted into a folder in this dataset.</small>
                </div>

                <div v-if="!form.createNewDataset" class="mb-3">
                    <label for="photogrammetry-output-folder" class="d-block mb-1"><strong>Output folder</strong></label>
                    <div class="d-flex gap-2">
                        <InputText id="photogrammetry-output-folder" v-model="form.destPath" class="flex-grow-1" style="min-width: 0"
                                   placeholder="photogrammetry_output" :invalid="!!destPathError"
                                   :aria-invalid="destPathError ? 'true' : undefined" :aria-describedby="destPathError ? 'photogrammetry-output-folder-error' : undefined"
                                   @input="destPathError = ''" />
                        <Button icon="fa-regular fa-folder-open" severity="secondary"
                                title="Browse dataset" aria-label="Browse dataset" @click="openOutputFolderPicker" />
                    </div>
                    <small v-if="destPathError" id="photogrammetry-output-folder-error" class="error-text d-block">{{ destPathError }}</small>
                    <small v-else class="muted">Extracted files will be placed in this folder.</small>
                </div>

                <template v-if="form.createNewDataset">
                    <div class="mb-3">
                        <label for="photogrammetry-new-dataset-name" class="d-block mb-1"><strong>New dataset name</strong></label>
                        <InputText id="photogrammetry-new-dataset-name" v-model="form.newDatasetName" v-slug-input class="w-100"
                                   placeholder="photogrammetry-results" :invalid="!!newDatasetNameError"
                                   :aria-invalid="newDatasetNameError ? 'true' : undefined"
                                   :aria-describedby="newDatasetNameError ? 'photogrammetry-new-dataset-name-error' : 'photogrammetry-new-dataset-name-help'"
                                   @input="newDatasetNameError = ''" />
                        <!-- The error of the name is under the name, not with the options -->
                        <small v-if="newDatasetNameError" id="photogrammetry-new-dataset-name-error" class="error-text d-block">{{ newDatasetNameError }}</small>
                        <small v-else id="photogrammetry-new-dataset-name-help" class="muted">A slug: {{ slugRuleText }}</small>
                    </div>
                    <div class="mb-3">
                        <label id="photogrammetry-visibility-label" for="photogrammetry-visibility" class="d-block mb-1"><strong>Visibility</strong></label>
                        <Select v-model="form.newDatasetVisibility" input-id="photogrammetry-visibility" aria-labelledby="photogrammetry-visibility-label"
                                :options="visibilityOptions" option-label="label" option-value="value"
                                class="w-100" />
                    </div>
                </template>
            </div>
        </div>

        <template #footer>
            <Button label="Cancel" severity="secondary" :disabled="submitting" @click="$emit('close')" />
            <Button label="Check Node" icon="fa-solid fa-heart-pulse" severity="secondary"
                    :loading="checkingNode" :disabled="startDisabled" @click="checkNode" />
            <Button label="Start" icon="fa-solid fa-play" class="pg-start" :loading="submitting" :disabled="startDisabled || !source" @click="submitPhotogrammetry" />
        </template>
    </Window>

    <DialogHost :dialogs="dialogs" />

    <!-- The token of the user for a node the operator shares -->
    <PersonalTokenDialog v-if="tokenNode" :node="tokenNode" @changed="onTokenChanged" @close="tokenNode = null" />

    <!-- Folder picker for output folder -->
    <FolderPicker v-if="outputFolderPickerOpen" :dataset="dataset" mode="folder"
                  :initial-path="form.destPath || ''" title="Select output folder"
                  @close="handleOutputFolderPickerClose" />
</template>

<script>
/**
 * The window that starts a photogrammetry run on a source of the dataset. It submits the task and emits `close` with
 * { taskId, params }, or with nothing when the user leaves; the opener follows the task (usePhotogrammetry).
 */
import { onBeforeUnmount } from 'vue';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useConfirm } from '@/composables/useConfirm';
import { useNotify } from '@/composables/useNotify';
import { escapeHtml } from '@/libs/sanitize';
import { VISIBILITY_OPTIONS, DEFAULT_VISIBILITY, visibilityName } from '@/libs/visibility';
import Button from 'primevue/button';
import Select from 'primevue/select';
import Window from '@/components/HubWindow.vue';
import InputText from 'primevue/inputtext';
import Textarea from 'primevue/textarea';
import Checkbox from 'primevue/checkbox';
import MessageBox from '@/components/MessageBox.vue';
import OdxOptionsEditor from '@/features/dataset/OdxOptionsEditor.vue';
import FolderPicker from '@/components/FolderPicker.vue';
import ProcessingNodeLine from '@/features/processingNodes/ProcessingNodeLine.vue';
import PersonalTokenDialog from '@/features/processingNodes/PersonalTokenDialog.vue';
import PhotogrammetryDialogSource from './PhotogrammetryDialogSource.vue';
import { defaultNodeId, rowOf, hasUserRows, loadNodeOptions, loadNodeStatus, nodeActionRows, tokenActionLabel } from '@/libs/processingNodes/pickerRows';
import { refusalText, verificationResult } from '@/libs/processingNodes/nodeAnswers';
import { ORG_NODE_ACCEPTED } from '@/libs/processingNodes/nodeSentences';
import { nodeLoadText } from '@/libs/tasks/taskFormat';
import { slugProblem, slugDescription, vSlugInput } from '@/libs/slug';
import { useMediaMatch } from '@/composables/useStackedLayout';
import { WIDE_MEDIA_QUERY } from '@/libs/responsiveColumns';
import { photogrammetryOf, photogrammetryDisabledMessage } from '@/composables/usePhotogrammetry';
import { ODM_PRESETS } from '@/libs/photogrammetry/presets';
import { FILE_OPTIONS, readOptionFile } from '@/libs/photogrammetry/optionFiles';

export default {

    // ASCII capitals typed in a slug field become lowercase
    directives: { slugInput: vSlugInput },
    components: {
        DialogHost, Button, Select, Window, InputText, Textarea, Checkbox, MessageBox, OdxOptionsEditor, FolderPicker, ProcessingNodeLine, PersonalTokenDialog, PhotogrammetryDialogSource
    },

    props: {
        dataset: { type: Object, required: true },
        // What the source list starts from: files and folders of the dataset, '' is its root
        paths: { type: /** @type {import('vue').PropType<string[]>} */ (Array), default: () => [''] }
    },

    emits: ['close'],

    setup(props) {
        const dialogs = useDialogs();
        const confirm = useConfirm(dialogs);
        // Not rendered: whether the window is gone, and the file read that the last choice of each option waits for
        const life = { closed: false };
        const reads = /** @type {Record<string, { path: string }>} */ ({});
        onBeforeUnmount(() => { life.closed = true; });
        return {
            dialogs, confirm, life, reads, notify: useNotify(), photogrammetry: photogrammetryOf(props.dataset), nodeLoadText,
            wideScreen: useMediaMatch(WIDE_MEDIA_QUERY)
        };
    },

    data() {
        return {
            // The nodes are read: the form has its node
            ready: false,
            sources: this.paths,
            // What the source list gives to start with: { paths, exclude }
            source: null,
            // The options taken from a file of the dataset, by option name: { path, value }
            fileOptions: {},
            // Why a file could not be used, by path
            useErrors: {},
            submitting: false,
            // The shared node whose token dialog is open
            tokenNode: null,
            // What the last Test of an organization node said, by node id, and the node being tested
            nodeTestResults: {},
            testingNodeId: null,
            form: {
                nodeId: undefined,
                name: '',
                preset: 'default',
                optionsText: '',

                destPath: 'photogrammetry_output',
                createNewDataset: false,
                newDatasetName: '',
                newDatasetVisibility: DEFAULT_VISIBILITY
            },
            optionsError: '',
            // The node did not answer the list of its options: the window says so in place of the list
            optionsLoadFailed: false,
            // The refusal of the name of the new dataset, under its field
            newDatasetNameError: '',
            destPathError: '',
            checkingNode: false,
            nodeStatus: null,
            availableOdmOptions: [],
            customOptions: [],
            visibilityOptions: [...VISIBILITY_OPTIONS],
            outputFolderPickerOpen: false
        };
    },

    computed: {
        nodes() {
            return this.photogrammetry.nodes;
        },
        // The slug rule of the Registry, as the new dataset name field shows it
        slugRuleText() {
            return slugDescription();
        },

        // The rows say where they come from and what state they are in: some node is not one of the operator's
        nodesDecorated() {
            return hasUserRows(this.nodes);
        },
        // The row the form is on
        selectedNode() {
            return rowOf(this.nodes, this.form.nodeId) || null;
        },
        // The rows listed with their action: the shared nodes (the token of the user) and the organization nodes to test
        actionNodes() {
            return nodeActionRows(this.nodes, this.nodeTestResults);
        },
        // Nodes are offered and none is selected that a task can start on: Check Node and Start wait
        startDisabled() {
            return this.nodes.length > 0 && !this.selectedNode?.submittable;
        },

        /** The list of the node's options is shown: the window has the height (and the width) for it. */
        optionsListShown() {
            return this.form.preset !== 'custom' && this.availableOdmOptions.length > 0;
        },

        selectedPreset() {
            return ODM_PRESETS.find(p => p.id === this.form.preset) || ODM_PRESETS[0];
        },
        odmPresetOptions() {
            // sort by label for better UX
            return [...ODM_PRESETS].sort((a, b) => a.label.localeCompare(b.label));
        },

        // The options of the node a file can be the value of; the Custom profile has its own JSON
        useAsChoices() {
            if (this.form.preset === 'custom') return [];
            return FILE_OPTIONS.filter(name => this.availableOdmOptions.some(o => o.name === name));
        },
        // The option each file is used as, while the form still has that value
        usedAs() {
            return Object.fromEntries(Object.entries(this.fileOptions)
                .filter(([name, file]) => this.customOptions.some(o => o.name === name && o.value === file.value))
                .map(([name, file]) => [file.path, name]));
        }
    },

    async mounted() {
        await this.photogrammetry.load();
        if (this.life.closed) return;
        this.form.nodeId = defaultNodeId(this.nodes);
        this.ready = true;
        // Load NodeODX options for the selected node
        this.loadOdmOptions();
        // The state of a stored node may have changed since the rows were read
        this.refreshNodeRows();
    },

    methods: {

        // Takes the value of an option from a file of the source, or gives the option back ('' for `name`)
        async useFileAs(item, name) {
            const previous = this.usedAs[item.path];
            if (previous) this.customOptions = this.customOptions.filter(o => o.name !== previous);
            delete this.useErrors[item.path];
            // A later choice for the file, or for the option, replaces a read still on its way
            for (const [option, read] of Object.entries(this.reads)) {
                if (read.path === item.path) delete this.reads[option];
            }
            if (!name) return;
            const read = { path: item.path };
            this.reads[name] = read;
            try {
                const value = await readOptionFile(/** @type {any} */ (this.dataset), item);
                if (this.reads[name] !== read) return;
                this.customOptions = [...this.customOptions.filter(o => o.name !== name), { name, value }];
                this.fileOptions[name] = { path: item.path, value };
            } catch (e) {
                if (this.reads[name] === read) this.useErrors[item.path] = e.message;
            }
        },

        // Reads the rows again (the state of a node changes: a token was added, a node was verified or removed). The
        // node the form is on stays when a task can still start on it; else the first that can is selected
        async refreshNodeRows() {
            if (!await this.photogrammetry.refreshNodes()) return;
            const kept = this.selectedNode?.submittable ? this.selectedNode.id : undefined;
            const nodeId = kept ?? defaultNodeId(this.nodes);
            if (nodeId !== this.form.nodeId) {
                this.form.nodeId = nodeId;
                this.onNodeChanged();
            }
        },

        // A row that cannot be used is shown in the list and cannot be selected
        nodeNotSubmittable(node) {
            return !node.submittable;
        },

        openTokenDialog(node) {
            this.tokenNode = node;
        },

        // The token of the user was saved, removed or tested: the rows say what it did
        async onTokenChanged() {
            await this.refreshNodeRows();
        },

        tokenActionLabel,

        // Asks the Registry to test an organization node (a writer may): the answer is shown on the row, and the rows are
        // read again for the state the Registry stored. A node that is gone (404) is dropped by the same read
        async testOrgNode(node) {
            if (this.testingNodeId) return;
            this.testingNodeId = node.id;
            delete this.nodeTestResults[node.id];
            try {
                const answer = await this.dataset.registry.processingNodes.test(this.dataset.org, node.id);
                this.nodeTestResults[node.id] = verificationResult(answer, ORG_NODE_ACCEPTED);
                await this.refreshNodeRows();
            } catch (e) {
                this.nodeTestResults[node.id] = { severity: 'error', text: refusalText(e, 'The node was not tested') };
                if (e?.status === 404) await this.refreshNodeRows();
            } finally {
                this.testingNodeId = null;
            }
        },

        // Called from customized-option pill click. Delegates to OdxOptionsEditor.
        scrollToPresetOption(optionName) {
            const editor = /** @type {any} */ (this.$refs.odmEditor);
            if (editor && typeof editor.scrollToOption === 'function') {
                editor.scrollToOption(optionName);
            }
        },

        async loadOdmOptions() {
            this.optionsLoadFailed = false;
            const nodes = this.nodes || [];
            // Nodes are offered and none can be used: there are no options to read
            if (!this.form.nodeId && nodes.length > 0) {
                this.availableOdmOptions = [];
                return;
            }
            const nodeId = this.form.nodeId || 'default';
            try {
                const options = await loadNodeOptions(this.dataset.registry, this.dataset.org, nodes, nodeId) || [];
                // The user chose another node while this one answered
                if ((this.form.nodeId || 'default') !== nodeId) return;
                this.availableOdmOptions = options;
            } catch (e) {
                console.warn('Failed to load ODM options:', e);
                if ((this.form.nodeId || 'default') !== nodeId) return;
                this.availableOdmOptions = [];
                this.optionsLoadFailed = true;
            }
        },

        // Reload options and clear cached status when the target node changes.
        onNodeChanged() {
            this.nodeStatus = null;
            this.loadOdmOptions();
        },

        // Validates a dataset-relative path: no leading slash, not rooted, and no
        // "." / ".." segments. Returns an error message, or null when valid. An
        // empty path is valid here (the caller decides whether it is required).
        validateDatasetPath(path, label) {
            const raw = (path || '').trim();
            if (!raw) return null;
            if (raw.startsWith('/') || raw.startsWith('\\')) {
                return `${label} must not start with "/" or "\\" - use a path relative to the dataset root.`;
            }
            // Windows drive letter (C:\) or UNC (\\server)
            if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\')) {
                return `${label} must not be an absolute path.`;
            }
            const segments = raw.split(/[\\/]+/);
            if (segments.some(s => s === '.' || s === '..')) {
                return `${label} must not contain "." or ".." segments.`;
            }
            return null;
        },

        // Queries the server for the selected node's availability and queue stats.
        // Returns the status object (also stored in this.nodeStatus). { silent }: no toast (the submit).
        // The toast is the answer of the click on Check Node: a check that the submit makes first (silent) shows none
        async checkNode({ silent = false } = {}) {
            const nodes = this.nodes;
            const nodeId = this.form.nodeId || defaultNodeId(nodes);
            if (!nodeId) {
                this.notify.warn(nodes.length ? 'No processing node can be used yet.' : 'No NodeODX node is configured.', { summary: 'No processing node' });
                return null;
            }
            this.checkingNode = true;
            this.nodeStatus = null;
            try {
                const status = await loadNodeStatus(this.dataset.registry, this.dataset.org, nodes, nodeId);
                this.nodeStatus = status;
                if (!silent) {
                    if (status.reachable) {
                        this.notify.success(`${nodeLoadText(status)}.`, { summary: 'Node reachable' });
                    } else {
                        this.notify.error(status.errorMessage || 'The node did not respond.', { summary: 'Node unreachable' });
                    }
                }
                return status;
            } catch (e) {
                this.nodeStatus = { reachable: false, errorMessage: e.message };
                if (!silent) this.notify.error(e.message, { summary: 'Check failed' });
                return this.nodeStatus;
            } finally {
                this.checkingNode = false;
            }
        },

        // Builds the submit params, surfacing option/destination validation errors.
        // Returns the params object, or null when validation failed.
        _buildSubmitParams() {
            let options;
            if (this.form.preset === 'custom') {
                const text = (this.form.optionsText || '').trim();
                if (text) {
                    try {
                        options = JSON.parse(text);
                        if (!Array.isArray(options)) throw new Error('Options must be a JSON array');
                    } catch (e) {
                        this.optionsError = `Invalid options: ${e.message}`;
                        return null;
                    }
                }
            } else {
                // Merge preset defaults with user customizations
                const preset = this.selectedPreset;
                const presetOpts = preset.options || [];
                const merged = [...presetOpts];
                for (const custom of this.customOptions) {
                    const idx = merged.findIndex(o => o.name === custom.name);
                    if (idx >= 0) merged[idx] = custom;
                    else merged.push(custom);
                }
                options = merged.length ? merged : null;
            }

            // Validate output destination
            if (!this.form.createNewDataset) {
                if (!this.form.destPath || !this.form.destPath.trim()) {
                    this.destPathError = 'An output folder path is required.';
                    this._focusField('photogrammetry-output-folder');
                    return null;
                }
            } else {
                if (!this.form.newDatasetName || !this.form.newDatasetName.trim()) {
                    this.newDatasetNameError = 'A new dataset name is required.';
                    this._focusField('photogrammetry-new-dataset-name');
                    return null;
                }
                // The slug rule of the Registry (libs/slug.js), the text the Registry answers with
                const slugError = slugProblem(this.form.newDatasetName, 'Dataset');
                if (slugError) {
                    this.newDatasetNameError = slugError;
                    this._focusField('photogrammetry-new-dataset-name');
                    return null;
                }
            }

            // Both always: without `exclude` the Registry sends everything under the paths
            const params = { paths: this.source.paths, exclude: this.source.exclude };
            if (this.form.nodeId) params.nodeId = this.form.nodeId;
            if (this.form.name) params.name = this.form.name;
            if (options) params.options = options;
            // The profile names the run in the task lists (its label)
            const customized = this.form.preset !== 'custom' && this.customOptions.length > 0;
            params.profile = customized ? `${this.selectedPreset.label}, customized` : this.selectedPreset.label;

            params.createNewDataset = this.form.createNewDataset;
            if (!this.form.createNewDataset) {
                params.destPath = this.form.destPath.trim();
            } else {
                params.newDatasetName = this.form.newDatasetName;
                // The task parameters carry the name of the visibility
                params.newDatasetVisibility = visibilityName(this.form.newDatasetVisibility);
            }
            return params;
        },

        // The focus goes to the field that shows the error: the window is rendered outside the page, so by id
        _focusField(id) {
            this.$nextTick(() => document.getElementById(id)?.focus());
        },

        async submitPhotogrammetry() {
            this.optionsError = '';
            this.destPathError = '';
            this.newDatasetNameError = '';

            // Clean dataset-relative path validation: one error, inline at the field, which takes the focus
            if (!this.form.createNewDataset) {
                const destErr = this.validateDatasetPath(this.form.destPath, 'Output folder');
                if (destErr) {
                    this.destPathError = destErr;
                    this._focusField('photogrammetry-output-folder');
                    return;
                }
            }

            const params = this._buildSubmitParams();
            if (!params) return;

            // Pre-flight node check. We never hard-block on a full queue, but we
            // do ask for confirmation when the node appears unreachable.
            const status = await this.checkNode({ silent: true });
            if (status && !status.reachable && !await this.confirm({
                title: 'Processing node unreachable',
                message: `The selected processing node did not respond${status.errorMessage ? ` (${escapeHtml(status.errorMessage)})` : ''}.<br/>Do you want to start the task anyway?`,
                confirmText: 'Start anyway',
                warningTitle: 'Warning',
                warningMessage: 'The task may fail immediately if the node is offline.'
            })) return;
            // Cancelled while the node was checked: nothing is started
            if (this.life.closed) return;
            await this._doSubmit(params);
        },

        async _doSubmit(params) {
            this.submitting = true;
            try {
                // Submitted first: the opener follows the task and reads the list, which then has it
                const submit = await this.dataset.submitTask('photogrammetry', {
                    params: params,
                    force: false,
                });
                if (submit && submit.error) {
                    throw new Error(submit.error);
                }

                this.notify.info('The task is now queued on the processing node.', { summary: 'Photogrammetry started' });
                this.$emit('close', { taskId: submit.taskId, params });
            } catch (e) {
                if (e && e.status === 403) {
                    this.notify.error(e.message || photogrammetryDisabledMessage(this.photogrammetry.tool), { summary: 'Not available' });
                } else {
                    this.notify.error(e.message, { summary: 'Submit failed' });
                }
            } finally {
                this.submitting = false;
            }
        },

        // ---- output folder picker ----

        openOutputFolderPicker() {
            this.outputFolderPickerOpen = true;
        },

        handleOutputFolderPickerClose(result) {
            this.outputFolderPickerOpen = false;
            if (result) {
                this.form.destPath = result.path;
            }
        }
    }
};
</script>

<style scoped lang="scss">
@use '../../../../css/breakpoints' as *;

.muted {
    color: var(--ddb-text-muted);
}

.error-text {
    color: var(--ddb-danger);
}

/* Each tick disables Start until the Registry answers: a short wait does not show */
.pg-start:disabled {
    transition: all 0s 0.3s;
}

.pg-preset-tags {
    border: 1px solid var(--ddb-border);
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    background: var(--ddb-bg-light);
}

.pg-node-actions {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
}

.pg-node-actions li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    border: 1px solid var(--ddb-border);
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
}

.pg-node-action-main {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1 1 16rem;
}

.pg-node-details {
    border: 1px solid var(--ddb-border);
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    background: var(--ddb-bg-light);
    font-size: 0.9rem;
}

.pg-option-chip {
    display: inline-block;
    background: var(--ddb-primary);
    color: var(--ddb-text-on-color);
    border-radius: 12px;
    padding: 0.15rem 0.6rem;
    font-size: 0.78rem;
    font-family: monospace;
    font-weight: 500;
}

/* A long value (the JSON of a boundary) is cut: the click goes to the whole of it */
.pg-option-chip-clickable {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.2s ease;
}

.pg-option-chip-clickable:hover {
    background-color: var(--ddb-primary-hover);
}

/* The photogrammetry window. With the list of the node's options, from sm the window is 90vh high and its
   content a column: the form fields do not grow, the options list takes the free height (at least 12rem), so the
   only scroll area is the list. When the screen is too small for the fields and 12rem of list, the window scrolls as
   a whole, and nothing overlaps. Below sm (a phone) the window is as high as its content, and the list keeps its own
   height. Without the list (a Custom profile, a node that did not answer) the window is as high as its fields. */
.pg-layout {
    display: flex;
    flex-direction: column;
}

.pg-options {
    display: flex;
    flex-direction: column;
}

.pg-options > :deep(.odm-options-editor) {
    flex: 1 1 0px;
}

@media (max-width: 575.98px) {
    .pg-options :deep(.odm-options-content) {
        flex: none;
        max-height: 28rem;
    }
}

@media (min-width: 576px) {
    :global(#photogrammetry.p-dialog.window-dialog:has(.pg-layout.with-options)) {
        height: 90vh;
    }

    :global(#photogrammetry .p-dialog-content) {
        display: flex;
        flex-direction: column;
    }

    :global(#photogrammetry .window-footer) {
        flex: none;
    }

    .pg-layout.with-options {
        flex: 1 1 auto;
    }

    .with-options .pg-fields,
    .with-options .pg-output {
        flex: none;
    }

    .with-options .pg-options {
        flex: 1 1 0px;
    }
}

/* From the wide breakpoint the fields are on the left and the options on the right, twice as wide */
@include wide-up {
    .pg-layout.with-options {
        display: grid;
        grid-template-columns: 1fr 2fr;
        grid-template-rows: auto 1fr;
        column-gap: 1.5rem;
    }

    .pg-fields {
        grid-column: 1;
        grid-row: 1;
    }

    .pg-output {
        grid-column: 1;
        grid-row: 2;
    }

    .pg-options {
        grid-column: 2;
        grid-row: 1 / span 2;
    }
}
</style>
