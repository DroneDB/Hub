// @ts-check
/**
 * The health problems of the snapshot in words, and where each one is explained.
 */
import { formatDurationSeconds, formatPercent } from '@/libs/format';
import { jobName, jobTarget } from './jobText';

/** @typedef {import('./types').JobsProblem} JobsProblem */
/**
 * @typedef {object} ProblemView
 * @property {'warn'|'danger'} severity
 * @property {string} rule  the rule in a few words
 * @property {string} text
 * @property {{ jobId: string, tab?: undefined, query?: undefined }
 *   | { jobId?: undefined, tab: import('./tabs').JobsTab, query?: Record<string, string> }} target  what explains it:
 *   the drawer of a job, or a tab
 */

/** @param {JobsProblem['level']} level */
export const severityOf = level => (level === 'failure' ? 'danger' : 'warn');

/** @param {number|null|undefined} fraction  0..1 */
const percent = fraction => formatPercent(typeof fraction === 'number' ? fraction * 100 : null, 1);

/**
 * `words` with the duration in it, or nothing when the server sent none.
 * @param {number|null|undefined} seconds
 * @param {(duration: string) => string} words
 */
const withDuration = (seconds, words) => (typeof seconds === 'number' ? words(formatDurationSeconds(seconds)) : '');

/** @param {string|null|undefined} detail */
const withDetail = detail => (detail ? `: ${detail}` : '');

/**
 * @typedef {object} ProblemContext
 * @property {import('./types').JobsSnapshot|null} snapshot
 * @property {import('./jobText').ToolTitle} toolTitle
 */

/**
 * @type {Record<JobsProblem['rule'], { rule: string, tab: import('./tabs').JobsTab, query?: Record<string, string>,
 *   text: (problem: JobsProblem, context: ProblemContext) => string }>}
 */
const RULES = {
    'queue-without-server': {
        rule: 'no server', tab: 'servers',
        text: p => `No live server takes the jobs of the queue ${p.subject}.`
    },
    'server-heartbeat': {
        rule: 'heartbeat', tab: 'servers',
        text: (p, { snapshot }) => {
            const server = snapshot?.servers.find(s => s.id === p.subject);
            const name = server ? `${server.machine}:${server.kind}` : p.subject;
            return `The job server ${name} has sent no heartbeat${withDuration(p.value, d => ` for ${d}`)}.`;
        }
    },
    'host-lost': {
        rule: 'host lost', tab: 'servers',
        text: p => `The job host ${p.subject} is lost${withDuration(p.value, d => `: no report for ${d}`)}.`
    },
    'queue-latency': {
        rule: 'queue latency', tab: 'queues',
        text: p => `The oldest job of the queue ${p.subject} has waited${withDuration(p.value, d => ` ${d}`)}`
            + `${withDuration(p.limit, d => `, more than ${d}`)}.`
    },
    'long-run': {
        // A long run opens its job; the tab is for a problem that names none
        rule: 'long run', tab: 'tasks', query: { state: 'Processing' },
        text: (p, { snapshot, toolTitle }) => {
            const job = snapshot?.running.find(j => j.jobId === p.jobId);
            const what = job ? [jobName(job, toolTitle), jobTarget(job)].filter(Boolean).join(' on ') : p.subject;
            return `${what} has run${withDuration(p.value, d => ` for ${d}`)}${withDuration(p.limit, d => `, more than ${d}`)}.`;
        }
    },
    'failure-rate': {
        rule: 'failure rate', tab: 'tasks', query: { state: 'Failed', finished: '1h' },
        text: p => `${percent(p.value)} of the tasks finished in the last hour failed (limit ${percent(p.limit)}).`
    },
    'recurring-late': {
        rule: 'recurring late', tab: 'recurring',
        text: p => `Recurring job ${p.subject} is late${withDuration(p.value, d => `: it was due ${d} ago`)}.`
    },
    'recurring-not-scheduled': {
        rule: 'not scheduled', tab: 'recurring',
        text: p => `Recurring job ${p.subject} is not scheduled${withDetail(p.detail)}.`
    },
    'recurring-failed': {
        rule: 'recurring failed', tab: 'recurring',
        text: p => `Recurring job ${p.subject} failed at its last run${withDetail(p.detail)}.`
    },
    'id-headroom': {
        rule: 'id headroom', tab: 'storage',
        text: p => `${p.subject} has used ${percent(p.value)} of its ids.`
    },
    'disk-space': {
        rule: 'disk space', tab: 'servers',
        text: p => `The storage path ${p.subject} has ${percent(p.value)} of its space free.`
    }
};

/**
 * @param {JobsProblem} problem
 * @param {ProblemContext} context
 * @returns {ProblemView}
 */
export function describeProblem(problem, context) {
    const severity = severityOf(problem.level);
    // A rule of a newer Registry: said as it is
    const known = RULES[problem.rule];
    if (!known) return { severity, rule: problem.rule, text: `${problem.rule}: ${problem.subject}`, target: { tab: 'overview' } };
    const target = problem.rule === 'long-run' && problem.jobId
        ? { jobId: problem.jobId }
        : { tab: known.tab, query: known.query };
    return { severity, rule: known.rule, text: known.text(problem, context), target };
}

/**
 * How bad the problem of a rule about a subject is, or null when there is none: what a tile or a row is coloured by.
 * @param {JobsProblem[]} problems
 * @param {JobsProblem['rule']} rule
 * @param {string} subject
 * @returns {'warn'|'danger'|null}
 */
export function problemSeverity(problems, rule, subject) {
    const found = problems.filter(p => p.rule === rule && p.subject === subject);
    if (!found.length) return null;
    return found.some(p => p.level === 'failure') ? 'danger' : 'warn';
}
