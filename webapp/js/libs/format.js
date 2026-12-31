// @ts-check
/**
 * User-visible formatting: dates, durations, sizes, numbers, coordinates and
 * measures. Components format through this module only, so the app shows one format
 * per kind of value and a later i18n pass changes one file.
 *
 * Numbers and dates are written in the browser's locale (navigator.language): its
 * decimal sign and its group separator, through Intl. A quantity has its number of
 * decimals in PRECISION, and a typed number is read with parseNumber.
 *
 * A number put in a text field for the user to edit is written with formatInputNumber (the
 * locale's decimal sign, no group separators), never with formatNumber: parseNumber reads a
 * lone "." or "," as the decimal sign, so a grouped "1,234" would read back as 1.234.
 *
 * Empty input (null, undefined, '', invalid date) returns `placeholder`: '' by default for
 * dates, EMPTY_CELL for numbers; a date or a fact that is not known shows UNKNOWN.
 */

/**
 * @typedef {Date|number|string|null|undefined} DateInput  a Date, epoch milliseconds or an ISO string
 * @typedef {{ placeholder?: string }} EmptyOption
 */

/** What a date or a fact that is not known shows */
export const UNKNOWN = 'Unknown';

/** What an empty numeric table cell shows (an en dash) */
export const EMPTY_CELL = '\u2013';

/**
 * The locale numbers and dates are written and read in: the browser's; the runtime's
 * default without a navigator.
 * @returns {string|undefined}
 */
export function displayLocale() {
    return (typeof navigator !== 'undefined' && navigator.language) || undefined;
}

/**
 * The number of decimals of each quantity, the one table every view uses, so the same quantity
 * reads the same in a panel, a map label, a list and a chart.
 */
export const PRECISION = Object.freeze({
    /** a number of things: pixels, points, files */
    count: 0,
    /** a length in m or ft */
    length: 2,
    /** a length in km or mi */
    longLength: 3,
    /** an area in m², ha, km², ft² or acres */
    area: 2,
    /** a volume in m³ or yd³ */
    volume: 2,
    /** a weight in t or short tons */
    weight: 2,
    /** a bulk density in t/m³ or ST/yd³ */
    density: 3,
    /** an elevation in m or ft */
    elevation: 2,
    /** a ground speed in km/h or mph */
    speed: 1,
    /** a temperature in °C, °F or K */
    temperature: 1,
    /** a percentage */
    percent: 1,
    /** a size in KB, MB, GB... */
    bytes: 2,
    /** a value without a unit (an index, a band value) */
    value: 3
});

/** @typedef {keyof typeof PRECISION} Quantity */

/** @type {Map<string, Intl.NumberFormat>} */
const numberFormats = new Map();

/** One Intl.NumberFormat per locale and options, kept: map labels format on every frame */
function numberFormat(/** @type {Intl.NumberFormatOptions} */ options) {
    const locale = displayLocale();
    const key = `${locale}|${JSON.stringify(options)}`;
    let format = numberFormats.get(key);
    if (!format) {
        try {
            format = new Intl.NumberFormat(locale, options);
        } catch {
            // A locale the runtime does not know
            format = new Intl.NumberFormat(undefined, options);
        }
        numberFormats.set(key, format);
    }
    return format;
}

/** @param {number|Quantity} digits @returns {number} */
const decimalsOf = digits => (typeof digits === 'number' ? digits : PRECISION[digits] ?? PRECISION.value);

/**
 * A number in the browser's locale, with group separators: "59,090,002.25" in en, "59.090.002,25"
 * in it. Non-numbers pass through as text; no number (null, undefined, '', NaN, Infinity) is the
 * placeholder.
 * @param {unknown} value
 * @param {number|Quantity} [digits]  the decimals, or the quantity whose decimals (PRECISION) apply
 * @param {{ placeholder?: string, trim?: boolean, significant?: number, grouping?: boolean, latin?: boolean }} [options]
 *   trim: no trailing zeros ("1.5", not "1.50"); significant: at most this many significant
 *   digits instead of `digits` decimals; grouping false: no group separators (a coordinate);
 *   latin: Latin digits and the decimal sign parseNumber reads (a text field the user edits), whatever
 *   digits and decimal sign the locale writes (Arabic and Persian write "٣٫٥")
 */
export function formatNumber(value, digits = PRECISION.value, { placeholder = EMPTY_CELL, trim = false, significant, grouping = true, latin = false } = {}) {
    if (value === null || value === undefined || value === '') return placeholder;
    if (typeof value !== 'number') return String(value);
    if (!Number.isFinite(value)) return placeholder;
    /** @type {Intl.NumberFormatOptions} */
    let options;
    let shown = value || 0;
    if (significant) {
        options = { maximumSignificantDigits: significant };
    } else {
        const decimals = decimalsOf(digits);
        options = { minimumFractionDigits: trim ? 0 : decimals, maximumFractionDigits: decimals };
        // No "-0.00" for a small negative value rounded to zero
        if (Math.abs(shown) < 0.5 * Math.pow(10, -decimals)) shown = 0;
    }
    if (!latin) return numberFormat({ useGrouping: grouping, ...options }).format(shown);
    // The signs as typed ("-", not the U+2212 of fa), and without the direction marks around them (ar, fa, he)
    return numberFormat({ useGrouping: grouping, numberingSystem: 'latn', ...options }).formatToParts(shown)
        .map(p => LATIN_PART[p.type]?.() ?? p.value.replace(DIRECTION_MARKS, '')).join('');
}

/** The parts of a number in a text field the user edits that are written as parseNumber reads them */
const LATIN_PART = /** @type {Record<string, () => string>} */ ({ decimal: () => separators().decimal, minusSign: () => '-', plusSign: () => '+' });

/**
 * A number to put in a text field the user edits: the browser's decimal sign, no group separators,
 * no trailing zeros ("1234,5" in it, "1234.5" in en), so parseNumber reads it back as it is. ''
 * for no number.
 * @param {unknown} value
 * @param {number|Quantity} [digits]  at most this many decimals
 */
export function formatInputNumber(value, digits = 10) {
    return formatNumber(value, digits, { trim: true, grouping: false, placeholder: '', latin: true });
}

/**
 * The decimal sign and the group separator of the browser's locale as typed in a field: with Latin digits, and the
 * decimal sign "," or "." only (the locale's own when it is one of them, else "."): parseNumber reads no other.
 */
function separators() {
    const parts = numberFormat({ useGrouping: true, numberingSystem: 'latn' }).formatToParts(12345.6);
    const decimal = parts.find(p => p.type === 'decimal')?.value;
    return {
        decimal: decimal === ',' ? ',' : '.',
        group: parts.find(p => p.type === 'group')?.value ?? ','
    };
}

/**
 * The decimal sign of the browser's locale as written in a field ("," in it, "." in en and in the locales
 * whose own sign is neither "," nor ".", like Arabic and Persian).
 * @returns {string}
 */
export function decimalSeparator() {
    return separators().decimal;
}

// Machine number text: an optional sign, digits with an optional ".", an optional exponent
const MACHINE_NUMBER = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i;
// An exponent this large is not a number a range holds (Number reads it as Infinity or 0)
const MAX_EXPONENT = 400;

/**
 * A number the program wrote ("194.66", "1e-7"), as the same digits with the browser's decimal sign
 * ("194,66" in it): for showing a value the panel set in a field the user edits, where the user
 * reads and types numbers in their locale. There is no grouping and no rounding, so parseNumber
 * reads it back as the same number. An exponent is written out as digits (parseNumber does not read
 * "1e-7"), which neither rounds. '' and text that is not a number are returned as they are.
 * @param {string} text
 * @returns {string}
 */
export function localiseNumberText(text) {
    if (typeof text !== 'string') return text;
    const match = MACHINE_NUMBER.exec(text.trim());
    if (!match) return text;
    const [, sign, whole = '', fraction = '', exponent] = match;
    if (!whole && !fraction) return text;
    let integer = whole;
    let decimals = fraction;
    if (exponent !== undefined) {
        const shift = Number(exponent);
        if (Math.abs(shift) > MAX_EXPONENT) return text;
        const digits = whole + fraction;
        const point = whole.length + shift;
        if (point <= 0) {
            integer = '0';
            decimals = '0'.repeat(-point) + digits;
        } else if (point >= digits.length) {
            integer = digits + '0'.repeat(point - digits.length);
            decimals = '';
        } else {
            integer = digits.slice(0, point);
            decimals = digits.slice(point);
        }
    }
    integer = integer.replace(/^0+(?=\d)/, '') || '0';
    return sign + integer + (decimals ? decimalSeparator() + decimals : '');
}

/**
 * Numbers already written (formatNumber), one after the other: joined by ", ", or by "; " in a
 * locale whose decimal sign is a comma ("45,5; 9,25"), so the list stays readable.
 * @param {string[]} texts
 */
export function joinNumberTexts(texts) {
    return texts.join(separators().decimal === ',' ? '; ' : ', ');
}

/**
 * Numbers written one after the other, each with formatNumber, joined by joinNumberTexts.
 * @param {unknown[]} values
 * @param {number|Quantity} [digits]
 * @param {{ placeholder?: string, trim?: boolean, grouping?: boolean }} [options]
 */
export function formatNumberList(values, digits, options) {
    return joinNumberTexts(values.map(v => formatNumber(v, digits, options)));
}

/**
 * A percentage in the browser's locale, with the percent sign where and how the locale writes it: "24%" in en and it,
 * "24 %" (a no-break space) in de and fr. No number (null, undefined, NaN, Infinity) is the placeholder.
 * @param {unknown} percent  0 to 100 for a whole
 * @param {number|Quantity} [digits]  at most this many decimals
 * @param {{ placeholder?: string, trim?: boolean }} [options]  trim: false writes all the decimals ("5.0%", not "5%")
 */
export function formatPercent(percent, digits = 0, { placeholder = EMPTY_CELL, trim = true } = {}) {
    if (typeof percent !== 'number' || !Number.isFinite(percent)) return placeholder;
    const decimals = decimalsOf(digits);
    return numberFormat({ style: 'percent', minimumFractionDigits: trim ? 0 : decimals, maximumFractionDigits: decimals }).format(percent / 100);
}

// Grouped digits, "," standing for the group separator: groups of three ("1,234", "12,345,678"), or
// the Indian grouping of en-IN and hi-IN, groups of two before the last three ("12,34,567")
const groupedDigits = (/** @type {string} */ group) =>
    new RegExp(`^(\\d{1,3}(\\${group}\\d{3})+|\\d{1,2}(\\${group}\\d{2})+\\${group}\\d{3})$`);

// Group separators that are never a decimal sign: an apostrophe or a right single quotation mark
// (de-CH writes 1’234.5)
const APOSTROPHES = /['\u2019]/g;
/** The marks that set the direction of a text (Arabic, Persian and Hebrew numbers carry them around the sign): never part of a number */
const DIRECTION_MARKS = /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g;

/**
 * The digits of a number written with `decimal` and `group`, as JavaScript reads them ("1234.5"),
 * or null when the text is not written so.
 * @param {string} text  without sign or spaces
 * @param {string} decimal
 * @param {string} group
 */
function plainDigits(text, decimal, group) {
    const at = text.indexOf(decimal);
    const [whole, fraction] = at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
    if (!/^\d*$/.test(fraction)) return null;
    let digits = whole;
    if (whole.includes(group)) {
        if (!groupedDigits(group).test(whole)) return null;
        digits = whole.split(group).join('');
    } else if (!/^\d*$/.test(whole)) {
        return null;
    }
    if (!digits && !fraction) return null;
    return `${digits || '0'}.${fraction || '0'}`;
}

// Arabic-Indic and Eastern Arabic-Indic digits, and the Arabic decimal and thousands signs, as a keyboard of those
// locales types them
const NATIVE_DIGITS = /[\u0660-\u0669\u06F0-\u06F9\u066B\u066C]/g;
/** @param {string} c */
const latinOf = c => {
    const code = c.charCodeAt(0);
    if (code === 0x066B) return '.';
    if (code === 0x066C) return ',';
    return String(code >= 0x06F0 ? code - 0x06F0 : code - 0x0660);
};

/**
 * The number a user typed, by this rule: a lone "." or "," with no other separator is the
 * decimal sign, so "12.5" and "12,5" are 12.5 in every locale; any other text is read with the
 * browser's locale first ("1.234,5" is 1234.5 in it, "1,234.5" in en, "12,34,567.5" in en-IN), then
 * with the other convention. Spaces and apostrophes (group separators in fr and de-CH) are ignored,
 * and a leading + or - is the sign. NaN when the text is not a number.
 * @param {unknown} text
 * @returns {number}
 */
export function parseNumber(text) {
    if (typeof text === 'number') return Number.isFinite(text) ? text : NaN;
    if (typeof text !== 'string') return NaN;
    const { decimal, group } = separators();
    // \s includes the no-break spaces some locales group digits with
    let t = text.replace(/\s/g, '').replace(APOSTROPHES, '').replace(DIRECTION_MARKS, '').replace(NATIVE_DIGITS, latinOf);
    // Any other group separator than "." and "," is only ever a group separator
    if (group !== '.' && group !== ',' && !/\s/.test(group)) t = t.split(group).join('');
    let sign = 1;
    const signed = /^([+\-\u2212])(.*)$/.exec(t);
    if (signed) {
        sign = signed[1] === '+' ? 1 : -1;
        t = signed[2];
    }
    if (!t || !/^[\d.,]+$/.test(t)) return NaN;

    const separatorCount = (t.match(/[.,]/g) ?? []).length;
    let digits;
    if (separatorCount <= 1) {
        digits = plainDigits(t.replace(',', '.'), '.', ',');
    } else {
        const [localeDecimal, localeGroup] = decimal === ',' ? [',', '.'] : ['.', ','];
        digits = plainDigits(t, localeDecimal, localeGroup) ?? plainDigits(t, localeGroup, localeDecimal);
    }
    return digits === null ? NaN : sign * Number(digits);
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];

/**
 * A size in bytes, in binary units (1 KB = 1024 bytes) with at most `decimals` decimals:
 * "0 B", "1 KB", "1.46 MB", "1,5 GB" in it.
 * @param {number|null|undefined} bytes
 * @param {{ decimals?: number, placeholder?: string }} [options]
 */
export function formatBytes(bytes, { decimals = PRECISION.bytes, placeholder = EMPTY_CELL } = {}) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return placeholder;
    if (bytes === 0) return '0 B';
    const k = 1024;
    const i = Math.max(0, Math.min(BYTE_UNITS.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(k))));
    return `${formatNumber(bytes / Math.pow(k, i), Math.max(0, decimals), { trim: true })} ${BYTE_UNITS[i]}`;
}

/**
 * Format a timestamp as a human-readable relative time string.
 * This is the single source of truth for "time ago" formatting across the app.
 * @param {number|null|undefined} ms - Millisecond timestamp (e.g., `Date.now()` or `new Date(str).getTime()`)
 * @returns {string} e.g. "just now", "5 minutes ago", "3 months ago", "2 years ago"
 */
export function formatTimeAgo(ms) {
    if (ms == null) return '';
    const diff = Date.now() - ms;
    const absDiff = Math.abs(diff);
    const suffix = diff >= 0 ? 'ago' : 'from now';
    const minutes = Math.floor(absDiff / 60000);
    const hours = Math.floor(absDiff / 3600000);
    const days = Math.floor(absDiff / 86400000);
    const months = Math.floor(days / 30);
    const years = Math.floor(days / 365);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} minute${minutes > 1 ? 's' : ''} ${suffix}`;
    if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ${suffix}`;
    if (days < 30) return `${days} day${days > 1 ? 's' : ''} ${suffix}`;
    if (months < 12) return `${months} month${months > 1 ? 's' : ''} ${suffix}`;
    return `${years || 1} year${years > 1 ? 's' : ''} ${suffix}`;
}

/**
 * The word that agrees with count: singular for 1, the plural form (singular + "s" unless
 * given) for any other count, e.g. pluralize(2, 'has', 'have') is "have".
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 */
export function pluralize(count, singular, plural = `${singular}s`) {
    return count === 1 ? singular : plural;
}

/**
 * A count and its noun, e.g. "1 file", "0 files", "3 files".
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 */
export function countOf(count, singular, plural) {
    return `${formatNumber(count, PRECISION.count, { trim: true })} ${pluralize(count, singular, plural)}`;
}

/**
 * The date of a value, or null when there is none: no value, a text that is not a date, or the
 * epoch 0 that a file without a date reports (a capture time of 0 is not known, not 1970).
 * @param {DateInput} value @returns {Date|null}
 */
function toDate(value) {
    if (value === null || value === undefined || value === '' || value === 0) return null;
    const d = value instanceof Date ? value : new Date(value);
    const ms = d.getTime();
    return isNaN(ms) || ms === 0 ? null : d;
}

/** @param {Intl.DateTimeFormatOptions} options */
function dateTimeFormat(options) {
    try {
        return new Intl.DateTimeFormat(displayLocale(), options);
    } catch {
        return new Intl.DateTimeFormat(undefined, options);
    }
}

/**
 * Locale date, e.g. "10/20/2026".
 * @param {DateInput} value
 * @param {EmptyOption} [options]
 */
export function formatDate(value, { placeholder = '' } = {}) {
    const d = toDate(value);
    return d ? dateTimeFormat({ year: 'numeric', month: 'numeric', day: 'numeric' }).format(d) : placeholder;
}

/**
 * A short date of a list of recent things: "28 Dec", with the year when it is not this one; `time` adds the time.
 * @param {DateInput} value
 * @param {{ time?: boolean, now?: Date }} [options]
 */
export function formatDayMonth(value, { time = false, now = new Date() } = {}) {
    const d = toDate(value);
    if (!d) return '';
    return dateTimeFormat({
        day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {})
    }).format(d);
}

/**
 * Locale date and time with 2-digit fields, in local time: "10/20/2026, 02:05 PM" in en-US,
 * "20/10/2026, 14:05" in it. Every date of the app is written so (Modified, Capture Time, Created).
 * @param {DateInput} value
 * @param {EmptyOption & { seconds?: boolean }} [options]
 */
export function formatDateTime(value, { placeholder = '', seconds = false } = {}) {
    const d = toDate(value);
    if (!d) return placeholder;
    return dateTimeFormat({
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {})
    }).format(d);
}

/**
 * Locale time of day with 2-digit fields, in local time: "02:05:09 PM" in en-US, "14:05:09" in it.
 * @param {DateInput} value
 * @param {EmptyOption & { seconds?: boolean }} [options]
 */
export function formatTime(value, { placeholder = '', seconds = true } = {}) {
    const d = toDate(value);
    if (!d) return placeholder;
    return dateTimeFormat({ hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }).format(d);
}

const UTC_CLOCK = /^(\d{2}):(\d{2}):(\d{2})$/;

/**
 * A UTC time of day ("HH:mm:ss", as the Registry writes the lines of a task log) in local time
 * (formatTime): the latest such moment that is not after `now` (a log line is never in the future).
 * The text as it is when it is not a time of day.
 * @param {string} clock  "HH:mm:ss" in UTC
 * @param {Date} [now]
 */
export function utcClockToLocal(clock, now = new Date()) {
    const m = UTC_CLOCK.exec(clock);
    if (!m) return clock;
    const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (h > 23 || min > 59 || s > 59) return clock;
    let ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, min, s);
    // A minute of slack for a server clock that runs a little ahead
    if (ms > now.getTime() + 60000) ms -= 86400000;
    return formatTime(ms, { seconds: true });
}

/**
 * "1h 2m 3s", "2m 3s", "3s".
 * @param {number|null|undefined} totalSeconds
 * @param {EmptyOption} [options]
 */
export function formatDurationSeconds(totalSeconds, { placeholder = '' } = {}) {
    if (totalSeconds === null || totalSeconds === undefined || totalSeconds < 0 || !isFinite(totalSeconds)) return placeholder;
    const s = Math.floor(totalSeconds);
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor(s / 60) % 60;
    const seconds = s % 60;
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
}

/**
 * Same as formatDurationSeconds, from milliseconds.
 * @param {number|null|undefined} ms
 * @param {EmptyOption} [options]
 */
export function formatDuration(ms, options) {
    return formatDurationSeconds(ms === null || ms === undefined ? ms : ms / 1000, options);
}

/**
 * Degrees, minutes, seconds: 45°30'00.00" N.
 * @param {number} degrees  decimal degrees
 * @param {'lat'|'lon'} axis
 */
export function toDms(degrees, axis) {
    // Whole hundredths of a second first, so that seconds that round up to 60 carry into the minute (and the minute into the degree)
    const hundredths = Math.round(Math.abs(degrees) * 3600 * 100);
    const d = Math.floor(hundredths / 360000);
    const m = Math.floor((hundredths - d * 360000) / 6000);
    const s = (hundredths - d * 360000 - m * 6000) / 100;
    const dir = axis === 'lat' ? (degrees >= 0 ? 'N' : 'S') : (degrees >= 0 ? 'E' : 'W');
    return `${d}°${m < 10 ? '0' : ''}${m}'${s < 10 ? '0' : ''}${s.toFixed(2)}" ${dir}`;
}

/** The decimals of a latitude or a longitude in decimal degrees as a point is written to read (about 10 cm) */
export const LAT_LON_DECIMALS = 6;

/**
 * A point to read and to paste elsewhere: "latitude, longitude" in decimal degrees with six decimals
 * (about 10 cm). Latitude comes first, as Google Maps and the OpenStreetMap search read a pasted pair.
 * @param {number} lat
 * @param {number} lon
 */
export function latLonText(lat, lon) {
    return `${lat.toFixed(LAT_LON_DECIMALS)}, ${lon.toFixed(LAT_LON_DECIMALS)}`;
}

/**
 * The same point in degrees, minutes, seconds: 23°56'24.63" S / 31°08'19.17" E.
 * @param {number} lat
 * @param {number} lon
 */
export function latLonDmsText(lat, lon) {
    return `${toDms(lat, 'lat')} / ${toDms(lon, 'lon')}`;
}

/** The latitudes a web map can show (Web Mercator stops at about 85.05° north and south) */
export const MAP_MAX_LATITUDE = 85.0511287798;

const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const DMS_PART = /(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″]|'')\s*)?([NSEW])/gi;
const LAT_LON_FORMAT = 'Write the point as "latitude, longitude", for example 45.5, 9.25';

/**
 * The degrees of a pair written in degrees, minutes, seconds (as latLonDmsText writes it, or as a map site
 * does: 23°56'24.63" S 31°08'19.17" E), or null when the text is not such a pair.
 * @param {string} text
 * @returns {{ lat: number, lon: number } | null}
 */
function parseDmsPair(text) {
    const parts = [...text.matchAll(DMS_PART)];
    if (parts.length !== 2) return null;
    // Nothing but the two parts and the separators between them
    if (text.replace(DMS_PART, '').replace(/[\s,;/]/g, '') !== '') return null;
    /** @type {{ lat?: number, lon?: number }} */
    const pair = {};
    for (const [, d, m, s, hemisphere] of parts) {
        const value = Number(d) + Number(m || 0) / 60 + Number(s || 0) / 3600;
        const h = hemisphere.toUpperCase();
        const axis = h === 'N' || h === 'S' ? 'lat' : 'lon';
        if (pair[axis] !== undefined) return null;
        pair[axis] = h === 'S' || h === 'W' ? -value : value;
    }
    return pair.lat === undefined || pair.lon === undefined ? null : { lat: pair.lat, lon: pair.lon };
}

/**
 * Reads a point typed or pasted by a user: "latitude, longitude" in decimal degrees (as latLonText writes it and as
 * Google Maps copies it; a space also separates the two; with a semicolon between them, a comma is the decimal mark:
 * 45,5; 9,25), or the pair in degrees, minutes, seconds with their hemispheres. A latitude must be one a web map can
 * show, a longitude within ±180°.
 * @param {string} text
 * @returns {{ lat: number, lon: number, error?: undefined } | { error: string }}
 */
export function parseLatLon(text) {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) return { error: 'Enter the latitude and the longitude of the point' };
    let pair = parseDmsPair(trimmed);
    if (!pair) {
        const parts = trimmed.includes(';')
            ? trimmed.split(/\s*;\s*/).map(part => part.replace(',', '.'))
            : trimmed.split(/\s*,\s*|\s+/);
        if (parts.length !== 2 || !parts.every(part => DECIMAL.test(part))) return { error: LAT_LON_FORMAT };
        pair = { lat: Number(parts[0]), lon: Number(parts[1]) };
    }
    const { lat, lon } = pair;
    if (Math.abs(lat) > MAP_MAX_LATITUDE) {
        const hint = Math.abs(lon) <= 90 && Math.abs(lat) <= 180 ? ' (is the longitude first? Latitude comes first)' : '';
        return { error: `The latitude must be between -85.05 and 85.05${hint}` };
    }
    if (Math.abs(lon) > 180) return { error: 'The longitude must be between -180 and 180' };
    return { lat, lon };
}

/** A value rounded to the decimals of `digits` (a number of decimals or a quantity) */
const roundTo = (/** @type {number} */ v, /** @type {number|Quantity} */ digits) => {
    const f = Math.pow(10, decimalsOf(digits));
    return Math.round(v * f) / f;
};

/**
 * A value and its unit, as the measuring functions return them: `value` rounded to the decimals of
 * the quantity, `text` the value in the browser's locale (no trailing zeros) and the unit.
 * @param {number} v @param {string} unit @param {number|Quantity} digits
 * @returns {{ value: number, unit: string, text: string }}
 */
const quantityParts = (v, unit, digits) =>
    ({ value: roundTo(v, digits), unit, text: `${formatNumber(v, digits, { trim: true })} ${unit}` });
const FEET_PER_M = 3.28084;
const M2_PER_ACRE = 4046.8564224;
// A square foot is 0.09290304 m² by definition
const SQUARE_FEET_PER_M2 = 1 / 0.09290304;

/**
 * @typedef {{ below: number, factor: number, unit: string, landDecimals: number }} AreaStep
 *   one unit of an area scale: it applies below `below` m², `factor` turns m² into it, and a
 *   land area shows `landDecimals` decimals in it
 */

/**
 * The units an area is shown in, smallest first: m², then ha from 1 ha, then km² from 100 km²;
 * ft², then acres from 1 acre. The last step applies at any size.
 * @type {Readonly<Record<'metric'|'imperial', readonly AreaStep[]>>}
 */
const AREA_SCALES = Object.freeze({
    metric: Object.freeze([
        { below: 1e4, factor: 1, unit: 'm²', landDecimals: 0 },
        { below: 1e8, factor: 1e-4, unit: 'ha', landDecimals: 1 },
        { below: Infinity, factor: 1e-6, unit: 'km²', landDecimals: 0 }
    ]),
    imperial: Object.freeze([
        { below: M2_PER_ACRE, factor: SQUARE_FEET_PER_M2, unit: 'ft²', landDecimals: 0 },
        { below: Infinity, factor: 1 / M2_PER_ACRE, unit: 'acres', landDecimals: 2 }
    ])
});

/**
 * The unit an area is shown in, for every view that shows one: a measured area, the area of a
 * piece of land, a stockpile footprint. Any units other than 'metric' are imperial.
 * @param {number} squareMeters
 * @param {'metric'|'imperial'|string} [units]
 * @returns {AreaStep}
 */
export function areaScale(squareMeters, units = 'metric') {
    const scale = units === 'metric' ? AREA_SCALES.metric : AREA_SCALES.imperial;
    return scale.find(step => squareMeters < step.below) ?? scale[scale.length - 1];
}

/**
 * Measured area in the user's units (see areaScale): "640 m²", "1.5 ha", "1,200 ft²", "3.71 acres".
 * @param {number} squareMeters
 * @param {'metric'|'imperial'|string} [units]
 * @returns {{ value: number, unit: string, text: string }}  value rounded to PRECISION.area decimals
 */
export function areaParts(squareMeters, units = 'metric') {
    const { factor, unit } = areaScale(squareMeters, units);
    return quantityParts(squareMeters * factor, unit, 'area');
}

/**
 * Measured length in the user's units: m below 1 km (PRECISION.length decimals), then km
 * (PRECISION.longLength decimals); feet for imperial. "110.4 m", "1.235 km", "3.28 ft"
 * @param {number} meters
 * @param {'metric'|'imperial'|string} [units]
 * @returns {{ value: number, unit: string, text: string }}  value rounded to the decimals of its unit
 */
export function lengthParts(meters, units = 'metric') {
    if (units !== 'metric') return quantityParts(meters * FEET_PER_M, 'ft', 'length');
    // On the value as it would show in metres, so 999.996 m is "1 km", not "1,000 m"
    return Math.abs(roundTo(meters, 'length')) >= 1000
        ? quantityParts(meters / 1000, 'km', 'longLength')
        : quantityParts(meters, 'm', 'length');
}

/** @param {number} squareMeters @param {string} [units] */
export const formatArea = (squareMeters, units) => areaParts(squareMeters, units).text;

/** @param {number} meters @param {string} [units] */
export const formatLength = (meters, units) => lengthParts(meters, units).text;

/**
 * Ground speed in the user's units, one decimal: km/h, or mph for imperial.
 * @param {number} metersPerSecond
 * @param {'metric'|'imperial'|string} [units]
 */
export function formatSpeed(metersPerSecond, units = 'metric') {
    return units === 'imperial'
        ? `${formatNumber(metersPerSecond * 2.23694, 'speed')} mph`
        : `${formatNumber(metersPerSecond * 3.6, 'speed')} km/h`;
}

const INCHES_PER_M = 39.3701;
const FEET_PER_MILE = 5280;

/**
 * A length with fixed decimals that keeps its unit at any size: m, or ft for imperial
 * (an altitude, a GPS accuracy).
 * @param {number} meters
 * @param {'metric'|'imperial'|string} [units]
 * @param {number} [decimals]
 * @returns {{ value: string, unit: string, text: string }}  value: the number as formatNumber writes it
 */
export function fixedLengthParts(meters, units = 'metric', decimals = PRECISION.length, { grouping = true } = {}) {
    const [v, unit] = units === 'imperial' ? [meters * FEET_PER_M, 'ft'] : [meters, 'm'];
    const value = formatNumber(v, decimals, { grouping });
    return { value, unit, text: `${value} ${unit}` };
}

// Values in the unit given by factor (per metre), joined: "5.0", "4.3 x 6.2"
function joinSides(/** @type {number[]} */ sidesMeters, /** @type {number} */ factor, /** @type {number} */ decimals) {
    return sidesMeters.map(s => formatNumber(s * factor, decimals)).join(' x ');
}

// Pixel sides that differ by less than this are shown as one value
const SQUARE_PIXEL_TOLERANCE = 0.05;

/**
 * The ground size of a raster pixel: cm/px below 1 m, then m/px; in/px below 1 ft,
 * then ft/px for imperial. A pixel whose sides differ by more than 5% shows both.
 * "5.0 cm/px", "0.50 cm/px", "4.3 x 6.2 cm/px", "2.0 in/px"
 * @param {number} xMeters
 * @param {number} yMeters
 * @param {'metric'|'imperial'|string} [units]
 */
export function formatPixelSize(xMeters, yMeters, units = 'metric') {
    const square = Math.abs(xMeters - yMeters) <= SQUARE_PIXEL_TOLERANCE * Math.max(xMeters, yMeters);
    const sides = square ? [(xMeters + yMeters) / 2] : [xMeters, yMeters];
    const max = Math.max(...sides);
    const [factor, unit] = units === 'imperial'
        ? (max * INCHES_PER_M < 12 ? [INCHES_PER_M, 'in/px'] : [FEET_PER_M, 'ft/px'])
        : (max < 1 ? [100, 'cm/px'] : [1, 'm/px']);
    const scaled = max * factor;
    const decimals = scaled < 1 ? 2 : scaled < 100 ? 1 : 0;
    return `${joinSides(sides, factor, decimals)} ${unit}`;
}

/**
 * The ground width and height of a raster: m below 1 km, then km; ft below 1 mile,
 * then mi for imperial. "179 x 193 m", "8.4 x 6.2 m", "1.79 x 1.93 km", "295 x 289 ft"
 * @param {number} widthMeters
 * @param {number} heightMeters
 * @param {'metric'|'imperial'|string} [units]
 */
export function formatExtent(widthMeters, heightMeters, units = 'metric') {
    const sides = [widthMeters, heightMeters];
    const max = Math.max(...sides);
    const [smallFactor, smallUnit, largeFactor, largeUnit, largeFrom] = units === 'imperial'
        ? [FEET_PER_M, 'ft', FEET_PER_M / FEET_PER_MILE, 'mi', FEET_PER_MILE / FEET_PER_M]
        : [1, 'm', 1 / 1000, 'km', 1000];
    if (max >= largeFrom) return `${joinSides(sides, largeFactor, 2)} ${largeUnit}`;
    return `${joinSides(sides, smallFactor, max * smallFactor >= 10 ? 0 : 1)} ${smallUnit}`;
}

/**
 * The area of a piece of land, in the units of areaScale with fixed decimals per unit.
 * "640 m²", "3.4 ha", "250 km²", "10764 ft²", "2.03 acres"
 * @param {number} squareMeters
 * @param {'metric'|'imperial'|string} [units]
 */
export function formatLandArea(squareMeters, units = 'metric') {
    const { factor, unit, landDecimals } = areaScale(squareMeters, units);
    return `${formatNumber(squareMeters * factor, landDecimals)} ${unit}`;
}

// A cubic yard and a short ton by definition
const M3_PER_CUBIC_YARD = 0.764554857984;
const TONNES_PER_SHORT_TON = 0.90718474;

/**
 * @typedef {{ factor: number, unit: string }} UnitStep  `factor` turns the metric value into `unit`
 * @typedef {{ volume: UnitStep, weight: UnitStep, density: UnitStep, perWeight: UnitStep }} BulkUnits
 *   the units of a pile of material: volume (m³), weight (t), density (t/m³) and the weight a price
 *   is per (t: its factor turns a price per tonne into a price per `unit`)
 */

/** @type {Readonly<Record<'metric'|'imperial', BulkUnits>>} */
const BULK_UNITS = Object.freeze({
    metric: Object.freeze({
        volume: { factor: 1, unit: 'm³' },
        weight: { factor: 1, unit: 't' },
        density: { factor: 1, unit: 't/m³' },
        perWeight: { factor: 1, unit: 't' }
    }),
    imperial: Object.freeze({
        volume: { factor: 1 / M3_PER_CUBIC_YARD, unit: 'yd³' },
        weight: { factor: 1 / TONNES_PER_SHORT_TON, unit: 'ST' },
        density: { factor: M3_PER_CUBIC_YARD / TONNES_PER_SHORT_TON, unit: 'ST/yd³' },
        perWeight: { factor: TONNES_PER_SHORT_TON, unit: 'ST' }
    })
});

/**
 * The units a stockpile is shown in: m³, t, t/m³ and prices per tonne; yd³, short tons, ST/yd³
 * and prices per short ton for imperial. Values are kept metric and converted for display only.
 * @param {'metric'|'imperial'|string} [units]
 * @returns {BulkUnits}
 */
export function bulkUnits(units = 'metric') {
    return units === 'metric' ? BULK_UNITS.metric : BULK_UNITS.imperial;
}

/**
 * A quantity of a pile of material, given metric, in the user's units with the decimals of
 * PRECISION (no trailing zeros); the placeholder for no number.
 * @param {'volume'|'weight'|'density'} kind
 * @param {unknown} metric  m³, t or t/m³
 * @param {string} [units]
 * @param {string} [placeholder]
 */
function bulkText(kind, metric, units, placeholder = EMPTY_CELL) {
    if (typeof metric !== 'number' || !Number.isFinite(metric)) return placeholder;
    const { factor, unit } = bulkUnits(units)[kind];
    return `${formatNumber(metric * factor, kind, { trim: true })} ${unit}`;
}

/**
 * A volume in m³ in the user's units: "1,234.5 m³", "1,614.69 yd³". The stockpile panel and the
 * label of the pile on the map write it so.
 * @param {unknown} cubicMeters @param {string} [units] @param {EmptyOption} [options]
 */
export const formatVolume = (cubicMeters, units, { placeholder } = {}) => bulkText('volume', cubicMeters, units, placeholder);

/** A weight in tonnes in the user's units: "2,074.2 t", "2,286.43 ST". @param {unknown} tonnes @param {string} [units] @param {EmptyOption} [options] */
export const formatWeight = (tonnes, units, { placeholder } = {}) => bulkText('weight', tonnes, units, placeholder);

/** A bulk density in t/m³ in the user's units: "1.68 t/m³", "1.416 ST/yd³". @param {unknown} tonnesPerCubicMeter @param {string} [units] @param {EmptyOption} [options] */
export const formatDensity = (tonnesPerCubicMeter, units, { placeholder } = {}) => bulkText('density', tonnesPerCubicMeter, units, placeholder);

/**
 * A change with its sign: "+12.5 m³" for a gain, the formatter's own "-100 m³" for a loss, no sign for no change.
 * @param {number} value  the signed quantity
 * @param {(value: number) => string} format  writes the quantity without a sign for a gain
 */
export function formatSigned(value, format) {
    const text = format(value);
    return Number.isFinite(value) && value > 0 ? `+${text}` : text;
}

/**
 * The label of a stockpile (on the map, in the Measurement List, in the saved file's tooltip): its
 * volume, material and density, built at render time from the stored metric properties, in the
 * units the user has now (or the pile's own `unitSystem` when none is given), so Convert and a
 * reload show yd³ and ST like the stockpile panel. It leaves the title out: where the label is
 * shown, the title is the name heading above it.
 * @param {{ netVolume?: unknown, materialName?: string, materialDensity?: unknown, unitSystem?: string }} [props]
 * @param {string} [unitPref]  'metric' or 'imperial'
 * @returns {string}
 */
export function stockpileLabel(props, unitPref) {
    const p = props || {};
    const units = unitPref || p.unitSystem;
    const parts = [];
    if (typeof p.netVolume === 'number') parts.push(formatVolume(p.netVolume, units));
    if (p.materialName) parts.push(p.materialName);
    if (p.materialDensity) parts.push(formatDensity(p.materialDensity, units));
    return parts.join(' - ') || 'Stockpile';
}

// A name is cut where it has one of these: the shared start of the names of a set ends after one
const NAME_SEPARATOR = /[\s_\-./]/;

/**
 * A name cut to `max` characters by an ellipsis in the middle, so its start and its end (the date
 * and the extension of a file) both show. A name that fits is returned as it is.
 * @param {string} text
 * @param {number} max  at least 1
 * @returns {string}
 */
export function middleEllipsis(text, max) {
    const chars = Array.from(String(text ?? ''));
    if (chars.length <= max) return chars.join('');
    if (max < 4) return chars.slice(0, Math.max(0, max)).join('');
    // Half and half: once the shared start is dropped (distinctLabels) the start is what tells names apart, and the end has
    // the extension; the middle is what a name can lose
    const head = Math.ceil((max - 1) / 2);
    const tail = max - 1 - head;
    return chars.slice(0, head).join('') + '\u2026' + chars.slice(chars.length - tail).join('');
}

// The end of a name that a one-line label always shows (splitNameEnd): the extension and the characters before it
const NAME_END_MIN = 8;
const NAME_END_BEFORE_EXTENSION = 6;
const NAME_EXTENSION_MAX = 10;

/**
 * The extension of a file name or path, lowercase, without the dot: 'tif' for 'flights/DJI_0001.TIF', '' for a name
 * without one ('README', '.gitignore', 'notes.').
 * @param {string} name
 * @returns {string}
 */
export function extensionOf(name) {
    const base = String(name ?? '').split('/').pop() ?? '';
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * A name in two parts for a one-line label that is as wide as its box: the start, which css cuts with an ellipsis
 * when the box is too narrow, and the end, which always shows. The end is the extension and the 6 characters
 * before it, or the last 8 characters of a name with no extension, so 'DJI_..._georeferenced_final.tif' shows
 * as 'DJI_2023101... _final.tif'. A name of up to 8 characters is all end. Joined, the two parts are the name.
 * @param {string} text
 * @returns {{start: string, end: string}}
 */
export function splitNameEnd(text) {
    const chars = Array.from(String(text ?? ''));
    const dot = chars.lastIndexOf('.');
    const extension = dot > 0 && chars.length - dot <= NAME_EXTENSION_MAX ? chars.length - dot : 0;
    const endLength = Math.min(chars.length, Math.max(NAME_END_MIN, extension + NAME_END_BEFORE_EXTENSION));
    return { start: chars.slice(0, chars.length - endLength).join(''), end: chars.slice(chars.length - endLength).join('') };
}

/**
 * The labels of a set of layer or file names that are told apart at a glance: the start
 * that all the names share (up to its last separator) is dropped, so '..._08242018_16bit.tif' and
 * '..._08252018_16bit.tif' keep their dates, and a label that is still longer than `max` gets an
 * ellipsis in the middle (middleEllipsis), which keeps its end and its extension. A single name, or
 * names that are all the same, keep their whole text.
 * @param {string[]} names
 * @param {number} max  the longest label
 * @returns {string[]}  one label for each name, in the same order
 */
export function distinctLabels(names, max) {
    const list = names.map(n => String(n ?? ''));
    let labels = list;
    if (list.length > 1 && list.some(n => n !== list[0])) {
        let prefix = 0;
        while (list.every(n => n.length > prefix && n[prefix] === list[0][prefix])) prefix++;
        // A name that is the whole start of another one tells nothing by what follows it: the names stay whole
        if (list.some(n => n.length === prefix)) prefix = 0;
        // Back to the end of the last whole word, so a label never starts in the middle of one
        while (prefix > 0 && !NAME_SEPARATOR.test(list[0][prefix - 1])) prefix--;
        if (prefix > 0 && list.every(n => n.length > prefix)) labels = list.map(n => n.slice(prefix));
    }
    return labels.map(label => middleEllipsis(label, max));
}

/**
 * An amount of money in a currency, as the locale writes it: "$1,234.50", "€1,234.50".
 * An unknown currency code is written after the number.
 * @param {number} amount
 * @param {string} currency  an ISO 4217 code
 */
export function formatMoney(amount, currency) {
    try {
        return new Intl.NumberFormat(displayLocale(), { style: 'currency', currency }).format(amount);
    } catch {
        return `${formatNumber(amount, 2, { trim: true })} ${currency}`.trim();
    }
}

/** The currency of prices while the user has not chosen one (PREF.CURRENCY) */
export const DEFAULT_CURRENCY = 'USD';

const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * The currency a stored value names: an ISO 4217 code, upper-cased; the default for anything else
 * (a value written by hand or cut short).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeCurrency(value) {
    const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return CURRENCY_CODE.test(code) ? code : DEFAULT_CURRENCY;
}

// The currencies offered first, before the others in code order
const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'INR', 'BRL', 'MXN', 'ZAR'];

/**
 * The currencies to choose from, the common ones first: [{ value: 'EUR', label: 'EUR - Euro' }, ...].
 * The names are in English, as the rest of the interface, whatever the browser's language.
 * Without Intl.supportedValuesOf (an older browser) only the common ones.
 * @returns {{ value: string, label: string }[]}
 */
export function currencyChoices() {
    const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [];
    const rest = all.filter(code => !COMMON_CURRENCIES.includes(code)).sort();
    let names = null;
    try {
        names = new Intl.DisplayNames('en', { type: 'currency' });
    } catch { /* codes only */ }
    return [...COMMON_CURRENCIES, ...rest].map(code => {
        const name = names?.of(code);
        return { value: code, label: name && name !== code ? `${code} - ${name}` : code };
    });
}
