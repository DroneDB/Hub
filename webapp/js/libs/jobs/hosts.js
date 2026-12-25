// @ts-check
/** The job hosts of the Servers tab: what the snapshot knows of each machine, with what GET /sys/jobs/servers adds. */

/**
 * @typedef {object} MachineCard
 * @property {string} machine
 * @property {import('./types').JobsServer[]} servers
 * @property {import('./types').JobHost|null} host  its heartbeat
 * @property {import('./types').ProcessingBudget|null} budget
 */

/**
 * One card per machine that has a server or a heartbeat: a lost host has a heartbeat and no server. Without a
 * heartbeat, only the machine that answered has a budget.
 * @param {import('./types').JobsServer[]} servers
 * @param {import('./types').JobsServersInfo|null} info
 * @returns {MachineCard[]}
 */
export function machineCards(servers, info) {
    const hosts = new Map((info?.hosts ?? []).map(host => [host.machine, host]));
    const machines = [...new Set([...servers.map(s => s.machine), ...hosts.keys()])].sort((a, b) => a.localeCompare(b));
    return machines.map(machine => {
        const host = hosts.get(machine) ?? null;
        return {
            machine,
            servers: servers.filter(s => s.machine === machine),
            host,
            budget: host?.budget ?? (info?.machine === machine ? info.budget ?? null : null)
        };
    });
}
