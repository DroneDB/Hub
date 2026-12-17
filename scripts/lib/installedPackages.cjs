/**
 * Whether node_modules holds the packages the lockfile names. npm does not always replace a package whose
 * dependency is a tarball address when the address changes, so a tree can keep an older release than the one
 * package.json asks for, and a build from it ships that release (a model viewer that kept an old version did
 * not load the finer data of a detail chosen while a model was open). Shared by webpack.config.js, which
 * refuses to build from such a tree, and its spec.
 */
const fs = require('fs');
const path = require('path');

/** @param {string} file */
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

/**
 * The direct dependencies (dependencies and devDependencies of package.json) whose installed version is not
 * the lockfile's, or that are not installed.
 * @param {string} root the folder of package.json, package-lock.json and node_modules
 * @returns {string[]} one line per package, empty when the tree matches the lockfile
 */
function staleInstalls(root) {
    const pkg = readJson(path.join(root, 'package.json'));
    const locked = readJson(path.join(root, 'package-lock.json')).packages || {};
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort();
    const problems = [];
    for (const name of names) {
        const want = locked[`node_modules/${name}`]?.version;
        if (!want) continue;
        const manifest = path.join(root, 'node_modules', name, 'package.json');
        const have = fs.existsSync(manifest) ? readJson(manifest).version : null;
        if (have !== want) problems.push(`${name}: ${have ? `${have} installed` : 'not installed'}, the lockfile has ${want}`);
    }
    return problems;
}

module.exports = { staleInstalls };
