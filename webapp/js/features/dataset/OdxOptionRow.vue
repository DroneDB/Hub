/**
 * OdmOptionRow - Single NodeODX processing option row.
 *
 * Renders the appropriate input control based on option type (bool, enum,
 * string, int, float) or, for JSON, its domain. Shows help tooltip, reset
 * button, and warning for dangerous options.
 *
 * Props:
 *   option - Option object with name, type, domain, help, defaultValue, baseValue, value
 *            (baseValue: the value of the profile, else the node's default; defaultValue: the node's)
 *
 * Emits: update:value (the user entered a value), reset (the user asked for the base value back)
 */
<template>
    <div class="odm-option-row">
        <div class="odm-option-label">
            <span :id="labelId" class="odm-option-name">{{ option.name }}</span>
            <span v-if="domainLabel" class="odm-option-domain">({{ domainLabel }})</span>
            <i v-if="helpText" v-tooltip.bottom="helpText"
               class="fa-solid fa-circle-info odm-option-help" aria-hidden="true" />
            <span v-if="helpText" :id="helpId" class="visually-hidden">{{ helpText }}</span>
        </div>

        <div class="odm-option-control">
            <!-- Boolean: checkbox -->
            <Checkbox v-if="option.type === 'bool'" :model-value="localValue" :binary="true" :aria-labelledby="labelId" :aria-describedby="helpId"
                      @update:model-value="onInput" />

            <!-- Enum: select dropdown -->
            <Select v-else-if="isEnum" :model-value="localValue" :aria-labelledby="labelId" :aria-describedby="helpId" :options="enumChoices"
                    option-label="label" option-value="value" class="w-100" @update:model-value="onInput" />

            <!-- JSON: textarea with file import -->
            <template v-else-if="isJson">
                <Textarea :model-value="localValue" :aria-labelledby="labelId" :aria-describedby="helpId" rows="2"
                          placeholder="Paste JSON or load a file..." class="w-100" @update:model-value="onInput" />
                <Button type="button" severity="secondary" outlined size="small" icon="fa-solid fa-file-import" label="Load file"
                        class="odm-load-file" :aria-label="`Load file for ${option.name}`" @click="chooseFile" />
                <input ref="fileInput" type="file" hidden accept=".json,.geojson,application/json,application/geo+json"
                       :aria-label="`JSON file for ${option.name}`" @change="onFileChosen">
                <FieldError :id="labelId + '-file-error'" :message="fileError" />
            </template>

            <!-- String, int, float: text input -->
            <InputText v-else :model-value="localValue" :aria-labelledby="labelId" :aria-describedby="helpId" :placeholder="option.defaultValue ?? ''" class="w-100"
                       @update:model-value="onInput" />
        </div>

        <div class="odm-option-actions">
            <Button v-if="hasChanged" type="button" severity="secondary" text icon="fa-solid fa-rotate-left"
                    class="odm-reset-btn" :aria-label="`Reset ${option.name} to default`" @click="resetToDefault" />
        </div>

        <MessageBox v-if="showWarning" severity="warn" size="small" class="odm-option-warning">{{ warningText }}</MessageBox>
    </div>
</template>

<script>
import FieldError from '@/components/FieldError.vue';
import MessageBox from '@/components/MessageBox.vue';
import Checkbox from 'primevue/checkbox';
import Select from 'primevue/select';
import InputText from 'primevue/inputtext';
import Textarea from 'primevue/textarea';
import Button from 'primevue/button';
import Tooltip from 'primevue/tooltip';
import { useId } from 'vue';

const warnings = {
    'ignore-gsd': 'You might run out of memory if you use this option.'
};

export default {
    name: 'OdxOptionRow',

    components: { Checkbox, Select, InputText, Textarea, Button, FieldError, MessageBox },

    directives: { tooltip: Tooltip },

    props: {
        option: { type: Object, required: true }
    },

    emits: ['update:value', 'reset'],

    setup() {
        return { labelId: useId() };
    },

    data() {
        return {
            localValue: this.option.value !== undefined ? this.option.value : '',
            // Why the chosen file was not loaded
            fileError: ''
        };
    },

    computed: {
        // The option name labels the control, its help describes it (the tooltip is mouse-only)
        helpId() {
            return this.helpText ? this.labelId + '-help' : undefined;
        },
        isEnum() {
            return this.option.type === 'enum' && Array.isArray(this.option.domain);
        },
        // NodeODX sends a JSON option (boundary, cameras) as a string whose domain is "json"
        isJson() {
            return this.option.domain === 'json';
        },
        enumChoices() {
            if (!Array.isArray(this.option.domain)) return [];
            return this.option.domain.map(v => ({ label: v, value: v }));
        },
        domainLabel() {
            if (this.isEnum) return null;
            return typeof this.option.domain === 'string' ? this.option.domain : null;
        },
        // The Registry writes the choices and the default into the help: it is shown as it is
        helpText() {
            return this.option.help || '';
        },
        // The value the row has without a customization: the one of the profile, else the node's default
        baseValue() {
            return this.option.baseValue !== undefined ? this.option.baseValue : (this.option.defaultValue ?? '');
        },
        hasChanged() {
            return this.localValue !== '' && String(this.localValue) !== String(this.baseValue);
        },
        showWarning() {
            return !!warnings[this.option.name] && this.localValue !== '';
        },
        warningText() {
            return warnings[this.option.name] || '';
        }
    },

    watch: {
        // The profile or the editor changed the value: the control follows, and nothing is emitted: only
        // what the user does is a customization, a value that a profile sets is not
        'option.value'(val) {
            this.localValue = val !== undefined ? val : '';
        }
    },

    methods: {
        // The user changed the control
        onInput(value) {
            this.fileError = '';
            this.localValue = value;
            this.$emit('update:value', value);
        },
        // Back to the base value: the customization goes away (the editor removes it), it is not a value of the user
        resetToDefault() {
            this.fileError = '';
            this.localValue = this.baseValue;
            this.$emit('reset');
        },
        chooseFile() {
            this.fileError = '';
            /** @type {HTMLInputElement | undefined} */ (this.$refs.fileInput)?.click();
        },
        // The content of the file becomes the value, on one line; a file that is not JSON changes nothing
        async onFileChosen(event) {
            const input = event.target;
            const [file] = input.files ?? [];
            // Choosing the same file again must still fire a change
            input.value = '';
            if (!file) return;
            try {
                this.onInput(JSON.stringify(JSON.parse(await file.text())));
            } catch {
                this.fileError = `${file.name} is not a valid JSON file`;
            }
        }
    }
};
</script>

<style scoped>
.odm-option-row {
    padding: 0.4rem 0;
    border-bottom: 1px solid var(--ddb-border);
}

.odm-option-label {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.25rem;
}

.odm-option-name {
    font-family: monospace;
    font-weight: 600;
    font-size: 0.85rem;
}

.odm-option-domain {
    color: var(--ddb-text-muted);
    font-size: 0.8rem;
}

.odm-option-help {
    color: var(--ddb-primary);
    cursor: pointer;
    font-size: 0.85rem;
}

.odm-option-control {
    margin-left: 1.5rem;
    margin-bottom: 0.25rem;
}

.odm-load-file {
    margin-top: 0.25rem;
}

.odm-option-actions {
    margin-left: 1.5rem;
}

.odm-reset-btn {
    padding: 0.2rem 0.4rem;
    font-size: 0.8rem;
}

.odm-option-warning {
    margin-left: 1.5rem;
    margin-top: 0.25rem;
}
</style>
