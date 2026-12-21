<template>
    <Window v-if="show" id="fileAvailabilityDialog" :title="title" modal size-class="dialog-lg" fixed-size @close="handleClose">
        <div class="file-availability-dialog">
            <div class="content">
                <div class="description">
                    <MessageBox :severity="getMessageSeverity()">
                        <span style="white-space: pre-line;">{{ message }}</span>
                    </MessageBox>

                    <!-- Progress indicator for a build under way (queued or running) -->
                    <div v-if="(status === 'building' || status === 'queued') && waitingForBuild" class="build-progress">
                        <div class="ui active inline loader small" />
                        <span class="ms-2">Waiting for build completion...</span>
                        <div class="progress-timer">{{ formatWaitTime() }}</div>
                    </div>

                    <!-- What the administrator of the server does, for a file the server cannot read -->
                    <p v-if="hint && showDetails" class="admin-hint">
                        <strong>For the administrator:</strong> {{ hint }}
                    </p>

                    <!-- Build details if available -->
                    <div v-if="buildState && showDetails" class="build-details">
                        <h4>Build Details</h4>
                        <table class="ui very basic compact table">
                            <tbody>
                                <tr>
                                    <td><strong>Job ID:</strong></td>
                                    <td><code>{{ buildState.jobId }}</code></td>
                                </tr>
                                <tr>
                                    <td><strong>Status:</strong></td>
                                    <td>
                                        <Tag :value="buildState.currentState" :severity="tagSeverity(buildState.currentState)" />
                                    </td>
                                </tr>
                                <tr v-if="buildState.createdAt">
                                    <td><strong>Created:</strong></td>
                                    <td>{{ formatDate(buildState.createdAt) }}</td>
                                </tr>
                                <tr v-if="buildState.processingAt">
                                    <td><strong>Processing:</strong></td>
                                    <td>{{ formatDate(buildState.processingAt) }}</td>
                                </tr>
                                <tr v-if="buildState.failedAt">
                                    <td><strong>Failed:</strong></td>
                                    <td>{{ formatDate(buildState.failedAt) }}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            <div class="d-flex flex-wrap justify-content-end gap-2 mt-3 w-100">
                <Button v-if="hasAction('close')" severity="secondary" label="Close" @click="handleClose" />
                <Button v-if="hasAction('cancel')" severity="secondary" label="Cancel" @click="handleClose" />
                <Button v-if="hasAction('details')" :label="showDetails ? 'Hide Details' : 'Show Details'"
                        @click="toggleDetails" />
                <!-- A file with no place on the map: the tool that gives it one, for who may use it -->
                <Button v-if="hasAction('set-crs') && canSetCrs" icon="fa-solid fa-earth-europe"
                        label="Set Coordinate System" @click="$emit('set-crs', entry)" />
                <Button v-if="hasAction('start-build')"
                        :disabled="processing" icon="fa-solid fa-play"
                        label="Start Processing" @click="handleStartBuild" />
                <Button v-if="hasAction('retry-build')"
                        :disabled="processing" icon="fa-solid fa-rotate-right"
                        label="Retry Processing" @click="handleRetryBuild" />
                <Button v-if="hasAction('wait')" label="Wait" @click="handleClose" />
                <!-- Another viewer that shows the file, when its build could not make what this one needs -->
                <Button v-if="alternative" :label="alternative.label" :icon="alternative.icon"
                        class="file-availability-alternative" @click="$emit('open-alternative', alternative)" />
                <Button v-if="hasAction('wait-and-open')" severity="success"
                        :disabled="waitingForBuild" icon="fa-solid fa-hourglass-half"
                        :label="waitingForBuild ? 'Waiting...' : 'Wait and Open'"
                        @click="handleWaitAndOpen" />
            </div>
        </div>
    </Window>
</template>

<script>
import BuildManager from '@/libs/build/buildManager';
import Window from '@/components/HubWindow.vue';
import Button from 'primevue/button';
import MessageBox from '@/components/MessageBox.vue';
import Tag from 'primevue/tag';
import { formatDateTime } from '@/libs/format';
import { tagSeverity } from '@/libs/tasks/taskFormat';

export default {
    components: {
        Window, Button, MessageBox, Tag
    },
    props: {
        show: {
            type: Boolean,
            default: false
        },
        title: {
            type: String,
            required: true
        },
        message: {
            type: String,
            required: true
        },
        status: {
            type: String,
            required: true
        },
        actions: {
            type: Array,
            default: () => []
        },
        buildState: {
            type: Object,
            default: null
        },
        dataset: {
            type: Object,
            required: true
        },
        entry: {
            type: Object,
            required: true
        },
        // What the administrator does about a file the server cannot read, shown under Show Details
        hint: {
            type: String,
            default: ''
        },
        // Another viewer that shows the file ({ label, icon, view, to }: notGeneratedAlternative), offered as a button
        alternative: {
            type: Object,
            default: null
        },
        // The user may set the coordinate system of the file (the button of 'no-crs'): the dialog cannot tell, the page does
        canSetCrs: {
            type: Boolean,
            default: false
        }
    },
    emits: ['close', 'build-started', 'error', 'build-completed', 'build-failed', 'timeout', 'open-alternative', 'set-crs'],

    data() {
        return {
            showDetails: false,
            processing: false,
            waitingForBuild: false,
            waitStartTime: null,
            pollInterval: null
        };
    },

    beforeUnmount() {
        this.stopPolling();
    },

    methods: {
        handleClose() {
            this.stopPolling();
            this.$emit('close');
        },

        async handleStartBuild() {
            this.processing = true;
            try {
                await BuildManager.startBuild(this.dataset, this.entry.path, false);
                this.$emit('build-started', this.entry);

                // Automatically start waiting
                this.handleWaitAndOpen();
            } catch (error) {
                this.$emit('error', error.message);
                this.processing = false;
            }
        },

        async handleRetryBuild() {
            this.processing = true;
            try {
                await BuildManager.startBuild(this.dataset, this.entry.path, true);
                this.$emit('build-started', this.entry);

                // Automatically start waiting
                this.handleWaitAndOpen();
            } catch (error) {
                this.$emit('error', error.message);
                this.processing = false;
            }
        },

        handleWaitAndOpen() {
            this.waitingForBuild = true;
            this.waitStartTime = Date.now();
            this.startPolling();
        },

        startPolling() {
            this.stopPolling();

            this._pollTick = false;
            this.pollInterval = setInterval(async () => {
                // Guard against overlapping ticks if loadBuilds() is slower than the interval
                if (this._pollTick) return;
                this._pollTick = true;
                try {
                    const buildState = BuildManager.getBuildState(this.dataset, this.entry.path);

                    if (!buildState) {
                        // Reload builds
                        await BuildManager.loadBuilds(this.dataset);
                        return;
                    }

                    if (buildState.currentState === 'Succeeded') {
                        this.stopPolling();
                        this.$emit('build-completed', this.entry);
                        this.handleClose();
                    } else if (buildState.currentState === 'Failed') {
                        this.stopPolling();
                        this.waitingForBuild = false;
                        this.$emit('build-failed', buildState);
                    }

                    // Timeout after 5 minutes
                    if (Date.now() - this.waitStartTime > 300000) {
                        this.stopPolling();
                        this.waitingForBuild = false;
                        this.$emit('timeout');
                    }
                } catch (error) {
                    console.error('Error polling build state:', error);
                } finally {
                    this._pollTick = false;
                }
            }, 3000); // Poll every 3 seconds
        },

        stopPolling() {
            if (this.pollInterval) {
                clearInterval(this.pollInterval);
                this.pollInterval = null;
            }
        },

        toggleDetails() {
            this.showDetails = !this.showDetails;
        },

        hasAction(action) {
            return this.actions.includes(action);
        },

        getMessageSeverity() {
            switch (this.status) {
                case 'building':
                    return 'info';
                case 'failed':
                    return 'error';
                // On hold, unreadable by the server, an output its build could not make (a rebuild fails the same way), or no place on the map
                case 'blocked':
                case 'unsupported':
                case 'not-generated':
                case 'no-crs':
                    return 'warn';
                case 'queued':
                case 'notBuilt':
                    return 'info';
                case 'not-found':
                    return 'warn';
                default:
                    return 'info';
            }
        },

        tagSeverity,

        formatDate(value) {
            return formatDateTime(value, { placeholder: '-', seconds: true });
        },

        formatWaitTime() {
            if (!this.waitStartTime) return '';
            const elapsed = Math.floor((Date.now() - this.waitStartTime) / 1000);
            const minutes = Math.floor(elapsed / 60);
            const seconds = elapsed % 60;
            return `Elapsed time: ${minutes}m ${seconds}s`;
        }
    }
};
</script>

<style scoped>
.file-availability-dialog {
    max-width: 37.5rem;
}

.admin-hint {
    margin: var(--ddb-spacing-md) 0 0;
    color: var(--ddb-text-secondary);
}

.build-progress {
    margin-top: var(--ddb-spacing-lg);
    text-align: center;
    padding: var(--ddb-spacing-lg);
    background-color: var(--ddb-bg-light);
    border-radius: var(--ddb-radius-sm);
}

.progress-timer {
    margin-top: var(--ddb-spacing-sm);
    font-size: var(--ddb-font-size-base);
    color: var(--ddb-text-secondary);
}

.build-details {
    margin-top: var(--ddb-spacing-lg);
    background-color: var(--ddb-bg-light);
    padding: var(--ddb-spacing-lg);
    border-radius: var(--ddb-radius-sm);
}

.build-details h4 {
    margin-top: 0;
    margin-bottom: var(--ddb-spacing-sm);
}

.build-details code {
    font-size: var(--ddb-font-size-sm);
    background-color: var(--ddb-border-separator);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-xs);
    border-radius: var(--ddb-radius-sm);
}
</style>
