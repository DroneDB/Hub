<template>
    <div class="props-table-wrapper" :class="{ 'props-nested': depth > 0 }">
        <!-- The warning of the file (a coordinate system that was ignored, the files a build left out) stands out above
             its properties, on the whole width: one item for each thing it says -->
        <div v-if="warnings.length" class="entry-warning" role="note" aria-label="Warning">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true" />
            <ul class="entry-warning-lines" :class="{ several: warnings.length > 1 }">
                <li v-for="(line, i) in warnings" :key="i">{{ line }}</li>
            </ul>
        </div>

        <!-- Array at root level: each object or array as a sub-table, each number, text or flag as its value (a table
             takes an object or an array: the numbers of an extent are values) -->
        <div v-if="Array.isArray(tObj)" class="props-array-list">
            <div v-for="(item, index) in tObj" :key="index">
                <PropsTable v-if="item !== null && typeof item === 'object'" :obj="item" :depth="depth" :max-depth="maxDepth" />
                <template v-else>{{ scalarText(item) }}</template>
            </div>
        </div>

        <!-- Object: render as DataTable, one under its heading for each section of a grouped table -->
        <template v-else-if="tObj !== null && typeof tObj === 'object'">
            <section v-for="section in sections" :key="section.id" class="props-section" :class="{ 'props-section-card': section.label }"
                     :aria-label="section.label || undefined">
                <h4 v-if="section.label" class="props-section-title">
                    <i class="props-section-icon" :class="section.icon" aria-hidden="true" />
                    <span>{{ section.label }}</span>
                </h4>
                <DataTable :value="section.rows"
                           size="small"
                           class="props-datatable">
                    <Column field="displayKey" header="Property" style="width: 40%;" />
                    <Column header="Value">
                        <template #body="{ data }">
                            <div v-if="data.key === 'captureTime'">
                                {{ formatCaptureTime(data.rawValue) }}
                            </div>
                            <div v-else-if="data.key === 'bands' && Array.isArray(data.rawValue)">
                                {{ data.rawValue.map(bandLabel).join(', ') }}
                            </div>
                            <div v-else-if="data.key === 'dimensions' && Array.isArray(data.rawValue)">
                                {{ data.rawValue.join(', ') }}
                            </div>
                            <div v-else-if="typeof data.rawValue === 'boolean' && data.rawValue" class="bool-true" title="true">✓</div>
                            <div v-else-if="typeof data.rawValue === 'boolean'" class="bool-false" title="false">✗</div>
                            <!-- A path wraps after a folder separator, not inside a name (a name longer than the cell still breaks) -->
                            <div v-else-if="data.key === 'path' && typeof data.rawValue === 'string'" class="wrap path-value">
                                <template v-for="(part, i) in breakAfterPathSeparators(data.rawValue)" :key="i"><wbr v-if="i > 0">{{ part }}</template>
                            </div>
                            <div v-else-if="isEntryTypeRow(data)" class="copyable-row">
                                <span>{{ data.rawValue }}</span>
                                <Button icon="fa-regular fa-circle-question"
                                        size="small"
                                        text
                                        class="row-action-btn type-info-btn"
                                        :title="`What is ${data.rawValue}?`"
                                        :aria-label="`What is ${data.rawValue}?`"
                                        @click="typeInfoVisible = true" />
                            </div>
                            <div v-else-if="data.rawValue !== null && typeof data.rawValue === 'string'" class="wrap copyable-row">
                                <a v-if="isUrl(data.rawValue)" :href="data.rawValue" target="_blank" rel="noopener noreferrer">{{ data.rawValue }}</a>
                                <span v-else>
                                    <template v-for="(part, i) in linkCrsCodes(data.rawValue)" :key="i">
                                        <!-- The code with its parentheses and its info button: one run, no line break inside -->
                                        <span v-if="part.href" class="text-nowrap">{{ part.before }}{{ part.text }}{{ part.after }}<Button
                                            as="a"
                                            :href="part.href"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            icon="fa-regular fa-circle-question"
                                            size="small"
                                            text
                                            class="row-action-btn crs-info-btn"
                                            :title="`What is ${part.text}?`"
                                            :aria-label="`What is ${part.text}?`" /></span>
                                        <template v-else>{{ part.text }}</template>
                                    </template>
                                </span>
                                <Button v-if="copyableValues[data.key]"
                                        icon="fa-regular fa-copy"
                                        size="small"
                                        text
                                        class="row-action-btn"
                                        :title="`Copy ${copyableValues[data.key].label} to clipboard`"
                                        :aria-label="`Copy ${copyableValues[data.key].label} to clipboard`"
                                        @click="copyValue(copyableValues[data.key])" />
                            </div>
                            <div v-else-if="typeof data.rawValue === 'number'">
                                {{ formatValue(data.rawValue) }}
                            </div>
                            <!-- Object/array beyond max depth: show drill-down button -->
                            <Button v-else-if="shouldCollapse(data.rawValue)"
                                    :label="collapsedLabel(data.rawValue)"
                                    icon="fa-solid fa-arrow-up-right-from-square"
                                    size="small"
                                    severity="secondary"
                                    style="cursor: pointer"
                                    @click="openDrillDown(data.displayKey, data.rawValue)" />
                            <!-- A list of numbers or texts (the extent of a layer): its values on a line, not a table of each -->
                            <div v-else-if="isScalarList(data.rawValue)" class="wrap">
                                {{ data.rawValue.map(scalarText).join(', ') }}
                            </div>
                            <PropsTable v-else-if="data.rawValue !== null && typeof data.rawValue === 'object'"
                                        :obj="data.rawValue"
                                        :depth="depth + 1"
                                        :max-depth="maxDepth" />
                            <span v-else>-</span>
                            <small v-if="rowNotes[data.key]" class="row-note">{{ rowNotes[data.key] }}</small>
                        </template>
                    </Column>
                </DataTable>
            </section>
        </template>

        <!-- Scalar number -->
        <div v-else-if="typeof tObj === 'number'">
            {{ formatValue(tObj) }}
        </div>

        <!-- Scalar string / other -->
        <div v-else>
            {{ tObj !== undefined && tObj !== null ? tObj : '-' }}
        </div>

        <EntryTypeInfoDialog v-if="typeInfoVisible" :type="Number(entryType)" @close="typeInfoVisible = false" />

        <!-- Drill-down dialog: only mounted from the top-level instance to avoid stacking -->
        <Window v-if="depth === 0"
                v-model:visible="drillDownVisible"
                :title="drillDownTitle"
                modal
                close-modal-on-click
                width="75vw" max-width="1100px" height="auto">
            <PropsTable v-if="drillDownVisible"
                        :obj="drillDownData"
                        :depth="0"
                        :max-depth="Infinity"
                        :preserve-order="preserveOrder" />
        </Window>
    </div>
</template>

<script>
import { clone, sortObjectKeys } from '@/libs/utils';
import { tidyProperties, isUrl, linkCrsCodes, bandLabel } from '@/libs/propertiesUtils';
import { groupProperties, propertyLabel } from '@/libs/propertyGroups';
import { breakAfterPathSeparators } from '@/libs/responsiveColumns';
import { getEntryTypeInfo } from '@/libs/entryTypeInfo';
import { warningLines } from '@/libs/build/buildWarnings';
import DataTable from 'primevue/datatable';
import Column from 'primevue/column';
import Button from 'primevue/button';
import Window from '@/components/HubWindow.vue';
import EntryTypeInfoDialog from './EntryTypeInfoDialog.vue';
import { copyText } from '@/composables/useCopyText';
import { formatDateTime, formatNumber, UNKNOWN } from '@/libs/format';

/**
 * PropsTable - Recursive object/array-to-PrimeVue-DataTable renderer.
 *
 * Supports drill-down into nested objects via an inline dialog.
 * Formats captureTime, bands, dimensions and other well-known keys.
 *
 * Props:
 *   obj      - The value to render (any JSON-compatible type).
 *   depth    - Current recursion depth (default: 0).
 *   maxDepth - Maximum drill-down depth before showing raw JSON (default: 3).
 *   copyableValues - { rowKey: { text, label } }: a copy button on that top-level row
 *                    copies text (nested tables do not get it).
 *   rowNotes - { rowKey: text }: a muted line under the value of that top-level row
 *              (e.g. "2 minutes ago" under the modified date).
 *   entryType - the entry type of the file shown: its top-level Type row opens a
 *               dialog that explains the type, and a grouped table puts its main section first.
 *   grouped  - the top-level rows of a file under section headings (File, Location, Camera...,
 *              libs/propertyGroups.js); nested tables and the drill-down are never grouped.
 *
 * EPSG and ESRI codes in string values stay plain text, followed by an info
 * button that opens their epsg.io page in a new tab.
 */
// The property that holds the warning of the file (buildAllProperties puts it first)
const WARNING_KEY = 'warning';

export default {
    name: 'PropsTable',
    components: {
        DataTable,
        Column,
        Button,
        Window,
        EntryTypeInfoDialog,
        PropsTable: () => import('./PropsTable.vue')
    },
    // Root instance exposes a drill-down opener that any nested PropsTable can
    // call via inject, regardless of how deep PrimeVue cells nest the tree.
    provide() {
        if (this.depth === 0) {
            return {
                propsTableOpenDrillDown: (title, value) => this.openDrillDownRoot(title, value)
            };
        }
        return {};
    },
    inject: {
        propsTableOpenDrillDown: { default: null }
    },
    props: {
        obj: {
            type: [Object, Array],
            required: true
        },
        preserveOrder: {
            type: Boolean,
            default: false
        },
        depth: {
            type: Number,
            default: 0
        },
        maxDepth: {
            type: Number,
            default: 2
        },
        copyableValues: {
            type: Object,
            default: () => ({}),
        },
        rowNotes: {
            type: Object,
            default: () => ({}),
        },
        // The rows under section headings (libs/propertyGroups.js); only the top-level table is grouped
        grouped: {
            type: Boolean,
            default: false
        },
        // A number; a string from a list response is read as its number
        entryType: {
            type: [Number, String],
            default: null
        }
    },
    data() {
        return {
            tObj: null,
            drillDownVisible: false,
            drillDownTitle: '',
            drillDownData: null,
            typeInfoVisible: false
        };
    },
    computed: {
        // The properties as rows, without the warning of the file: it is shown above the table (warnings)
        shownProperties() {
            if (!this.tObj || typeof this.tObj !== 'object' || Array.isArray(this.tObj)) return {};
            if (!this.warnings.length) return this.tObj;
            return Object.fromEntries(Object.entries(this.tObj).filter(([key]) => key !== WARNING_KEY));
        },
        // The tables to show: one under its heading for each section of a grouped table, else one without heading
        sections() {
            const toRow = (key, value, label = key) => ({ key, displayKey: this.beautify(label), rawValue: value });
            if (this.grouped && this.depth === 0) {
                return groupProperties(this.shownProperties, this.entryType).map(g => ({ ...g, rows: g.rows.map(r => toRow(r.key, r.value, r.label)) }));
            }
            const rows = Object.entries(this.shownProperties).map(([key, value]) => toRow(key, value));
            return [{ id: 'all', label: null, icon: null, rows }];
        },
        // The lines of the warning of the file (its top-level row); a nested "warning" is a property like the others
        warnings() {
            const isObject = this.depth === 0 && this.tObj !== null && typeof this.tObj === 'object' && !Array.isArray(this.tObj);
            return isObject ? warningLines(this.tObj[WARNING_KEY]) : [];
        }
    },
    watch: {
        obj: {
            handler() {
                this.processObject();
            },
            deep: true
        }
    },
    created() {
        this.processObject();
    },
    methods: {
        bandLabel,
        processObject() {
            try {
                if (this.obj === null || this.obj === undefined) {
                    this.tObj = null;
                    return;
                }

                let tObj = clone(this.obj);

                if (tObj !== null && typeof tObj === 'object' && !Array.isArray(tObj)) {
                    tidyProperties(tObj);

                    if (!this.preserveOrder) {
                        tObj = sortObjectKeys(tObj);
                    }
                }

                this.tObj = tObj;
            } catch (error) {
                console.error('Error processing object in PropsTable:', error);
                this.tObj = { error: 'Error displaying data' };
            }
        },

        beautify: propertyLabel,

        isUrl,

        // As Modified is written (formatDateTime); a capture time that is not known (missing or 0) is "Unknown"
        formatCaptureTime(value) {
            return formatDateTime(value, { placeholder: UNKNOWN, seconds: true });
        },

        // A number in the browser's locale, at most 3 decimals
        formatValue(value) {
            return formatNumber(value, 'value', { trim: true });
        },

        linkCrsCodes,

        breakAfterPathSeparators,

        // The top-level Type row of a file whose type has a description
        isEntryTypeRow(data) {
            return this.depth === 0 && data.key === 'type' && typeof data.rawValue === 'string' &&
                this.entryType !== null && getEntryTypeInfo(Number(this.entryType)) !== null;
        },

        // A value that is no object nor array, as a cell shows it: a number in the browser's locale, a missing one as -
        scalarText(value) {
            if (value === null || value === undefined) return '-';
            return typeof value === 'number' ? this.formatValue(value) : String(value);
        },

        // An array that holds only numbers, texts, flags or nothing: one value, not a table
        isScalarList(value) {
            return Array.isArray(value) && value.length > 0 && value.every(v => v === null || typeof v !== 'object');
        },

        // True if the value is an object/array that should be collapsed
        // behind a drill-down button (nested too deep or too large).
        shouldCollapse(value) {
            if (value === null || value === undefined) return false;
            if (typeof value !== 'object') return false;
            if (!isFinite(this.maxDepth)) return false;
            const nextDepth = this.depth + 1;
            if (nextDepth < this.maxDepth) return false;

            // Trivial containers stay inline
            if (Array.isArray(value)) {
                if (value.length === 0) return false;
                if (value.length <= 3 && value.every(v => v === null || typeof v !== 'object')) return false;
                return true;
            }
            const keys = Object.keys(value);
            if (keys.length === 0) return false;
            if (keys.length <= 3 && keys.every(k => value[k] === null || typeof value[k] !== 'object')) return false;
            return true;
        },

        collapsedLabel(value) {
            if (Array.isArray(value)) {
                return `View ${value.length} item${value.length === 1 ? '' : 's'}\u2026`;
            }
            const n = Object.keys(value).length;
            return `View ${n} propert${n === 1 ? 'y' : 'ies'}\u2026`;
        },

        openDrillDown(title, value) {
            if (typeof this.propsTableOpenDrillDown === 'function') {
                this.propsTableOpenDrillDown(title, value);
            } else {
                this.openDrillDownRoot(title, value);
            }
        },

        openDrillDownRoot(title, value) {
            this.drillDownTitle = title || 'Details';
            this.drillDownData = value;
            this.drillDownVisible = true;
        },

        // Copy a value to the clipboard and show a toast notification
        async copyValue({ text, label }) {
            try {
                await copyText(text);
                this.$notify.success(`${label[0].toUpperCase()}${label.slice(1)} copied to clipboard`, { summary: 'Copied' });
            } catch (e) {
                console.error('Failed to copy to clipboard:', e);
            }
        }
    }
};
</script>

<style scoped>
.props-table-wrapper {
    width: 100%;
}

/* A section of a grouped table is a heading bar with the icon of the section over its rows, as wide as the table (no
   border around it: the bar and the gap part it from the section before). Each section is a table of its own, so its
   first row sets the 40 % label column again */
.props-section + .props-section {
    margin-top: var(--ddb-spacing-sm);
}

.props-section-title {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    margin: 0;
    padding: var(--ddb-spacing-xs) var(--props-edge-padding, 0.5rem);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border);
    background-color: var(--ddb-bg-subtle);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--ddb-text);
}

.props-section-icon {
    width: 1rem;
    text-align: center;
    color: var(--ddb-primary);
}

/* The gap under a section closes its last row */
.props-section-card :deep(.p-datatable-tbody > tr:last-child > td) {
    border-bottom: none;
}

.copyable-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-right: 8px;
}

.copyable-row > span,
.copyable-row > a {
    min-width: 0;
    overflow-wrap: anywhere;
}

/* A small icon button after a value (copy, what is this type) */
.row-action-btn {
    flex-shrink: 0;
    padding: 2px !important;
    margin-left: 0.5rem !important;
}

.p-button-label {
    cursor: pointer !important;
}

.props-array-list {
    margin: 0;
    padding-left: 1rem;
}

/* Break at spaces first; a long hash or path still breaks anywhere. A line break
   in the value starts a new line (the resolution row puts the extent under the pixel size) */
.wrap {
    overflow-wrap: anywhere;
    white-space: pre-line;
}

.copyable-row a:not(.p-button) {
    color: var(--ddb-link);
}

/* Sits right after the code in running text, as far from it as the ? of the Type row is from the type (its margin and
   the 4 px gap of the row: 12 px), and looks like that button: it is a link (it opens epsg.io), but without the
   underline of a link, also when pointed at */
.row-action-btn.crs-info-btn {
    margin: 0 0.5rem 0 0.75rem !important;
    vertical-align: middle;
    cursor: pointer;
}

.crs-info-btn,
.crs-info-btn:hover,
.crs-info-btn:focus-visible {
    text-decoration: none;
}

.crs-info-btn :deep(*) {
    cursor: pointer;
}

/* The warning yellow with dark text, in both themes, as wide as the panel and in the size of the rows under it */
.entry-warning {
    display: flex;
    align-items: baseline;
    gap: var(--ddb-spacing-sm);
    margin-bottom: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-sm);
    border-radius: 4px;
    background-color: var(--ddb-warning);
    color: var(--ddb-text-on-warning);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
}

/* A build writes one line for each thing it could not do: each is an item of its own, with a bullet and a gap when
   there are several, so the second does not read as the end of the first */
.entry-warning-lines {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
}

.entry-warning-lines.several {
    padding-left: 1.1em;
    list-style: disc;
}

.entry-warning-lines > li + li {
    margin-top: var(--ddb-spacing-xs);
}

.row-note {
    display: block;
    font-size: 0.75rem;
    color: var(--ddb-text-muted);
}

.bool-true {
    color: var(--ddb-success-text);
    font-weight: bold;
}

.bool-false {
    color: var(--ddb-danger);
    font-weight: bold;
}

.props-datatable :deep(.p-datatable-thead) {
    display: none;
}

/* The table is as wide as its panel, never wider: a long value wraps in its cell */
.props-datatable :deep(table) {
    table-layout: fixed;
    width: 100%;
}

.props-datatable :deep(.p-datatable-tbody > tr > td) {
    min-width: 0;
    overflow-wrap: anywhere;
}

/* Long labels wrap at spaces, so the table never gets wider than a narrow panel */
.props-datatable :deep(.p-datatable-tbody > tr > td:first-child) {
    font-weight: 600;
    width: 40%;
    vertical-align: top;
}

.props-datatable :deep(.p-datatable-tbody > tr > td) {
    padding: 0.3rem 0.5rem;
    font-size: 0.85rem;
    vertical-align: top;
}

/* The outer sides of the top-level table: as far from its edges as the container asks (--props-edge-padding, the
   detail panel gives the room of its buttons), so the labels, the values and the headings line up with what is
   above and below the table. The cells of a table nested in a cell keep their own padding */
.props-table-wrapper:not(.props-nested) > .props-section > .props-datatable > :deep(.p-datatable-table-container > table > .p-datatable-tbody > tr > td:first-child) {
    padding-left: var(--props-edge-padding, 0.5rem);
}

.props-table-wrapper:not(.props-nested) > .props-section > .props-datatable > :deep(.p-datatable-table-container > table > .p-datatable-tbody > tr > td:last-child) {
    padding-right: var(--props-edge-padding, 0.5rem);
}

/* Nested PropsTable inside a cell */
.props-datatable :deep(.p-datatable-tbody > tr > td .props-datatable) {
    margin: 0;
}

/* A table in a cell stacks each key over its value: side by side, each level had 60 % of the width of its parent, so
   two levels down ("Vector > Crs") the keys broke one letter per line and the values were cut. Keys break at spaces */
.props-nested > .props-section > .props-datatable :deep(table),
.props-nested > .props-section > .props-datatable :deep(.p-datatable-tbody),
.props-nested > .props-section > .props-datatable :deep(.p-datatable-tbody > tr),
.props-nested > .props-section > .props-datatable :deep(.p-datatable-tbody > tr > td) {
    display: block;
    width: 100%;
}

.props-nested > .props-section > .props-datatable :deep(.p-datatable-tbody > tr > td:first-child) {
    width: 100%;
    overflow-wrap: normal;
    word-break: normal;
    padding-bottom: 0;
    border-bottom: none;
}

.props-nested > .props-section > .props-datatable :deep(.p-datatable-tbody > tr > td:last-child) {
    padding-left: var(--ddb-spacing-sm);
}
</style>
