// @ts-check
/**
 * A cron expression in words, for the patterns the schedules of the Registry use. Hangfire reads them in UTC. A pattern
 * with no sentence here is shown as it is written.
 */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * @param {string} field
 * @param {number} max
 * @returns {number|null}  the field when it is one number up to `max`
 */
const number = (field, max) => (/^\d+$/.test(field) && Number(field) <= max ? Number(field) : null);

/**
 * The n of `*` or `*\/n`. Cron starts the count again at each hour or day, so only an n that divides `range` is
 * truly "every n".
 * @param {string} field
 * @param {number} range
 * @returns {number|null}
 */
function step(field, range) {
    if (field === '*') return 1;
    const n = Number(/^\*\/(\d+)$/.exec(field)?.[1]);
    return n > 0 && range % n === 0 ? n : null;
}

/** @param {number} hour @param {number} minute */
const clock = (hour, minute) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} UTC`;

/**
 * @param {string|null|undefined} cron  5 fields, or "disabled"
 * @returns {string}
 */
export function cronText(cron) {
    const text = (cron ?? '').trim();
    const fields = text.split(/\s+/);
    if (fields.length !== 5 || fields[3] !== '*') return text;
    const [minutes, hours, day, , weekday] = fields;
    const minute = number(minutes, 59);
    const hour = number(hours, 23);

    if (day === '*' && weekday === '*') {
        const everyMinutes = step(minutes, 60);
        if (everyMinutes && hours === '*') return everyMinutes === 1 ? 'every minute' : `every ${everyMinutes} minutes`;
        if (minute === null) return text;
        const everyHours = step(hours, 24);
        if (everyHours === 1) return `every hour, at minute ${minute}`;
        if (everyHours) return `every ${everyHours} hours${minute ? `, at minute ${minute}` : ''}`;
        return hour === null ? text : `every day at ${clock(hour, minute)}`;
    }

    if (minute === null || hour === null) return text;
    if (day === '*') {
        const of = number(weekday, 7);
        return of === null ? text : `every ${WEEKDAYS[of % 7]} at ${clock(hour, minute)}`;
    }
    const date = number(day, 31);
    return weekday === '*' && date ? `on day ${date} of every month at ${clock(hour, minute)}` : text;
}
