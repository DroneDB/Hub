/**
 * A build ships what node_modules holds: the packages there are the lockfile's releases, and webpack refuses to
 * build from a tree where one is not.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WEBSFM_DIST, missingWebsfm, staleInstalls } from '../../../scripts/lib/installedPackages.cjs';

const ROOT = path.resolve(__dirname, '../../..');

const dirs = [];
afterEach(() => dirs.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })));

/** A project folder with these package.json dependencies, lockfile versions and installed versions. */
function project({ deps = {}, devDeps = {}, locked = {}, installed = {} }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-'));
    dirs.push(root);
    const write = (file, json) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), JSON.stringify(json));
    };
    write('package.json', { dependencies: deps, devDependencies: devDeps });
    write('package-lock.json', { packages: Object.fromEntries(Object.entries(locked).map(([n, version]) => [`node_modules/${n}`, { version }])) });
    for (const [n, version] of Object.entries(installed)) write(`node_modules/${n}/package.json`, { name: n, version });
    return root;
}

describe('installed packages', () => {
    it('names a package that kept an older release than the lockfile, and one that is not installed', () => {
        const root = project({
            deps: { 'bm3d-viewer': 'https://example.com/bm3d-viewer-1.4.0.tgz', vue: '^3.5.0' },
            devDeps: { vitest: '^3.0.0' },
            locked: { 'bm3d-viewer': '1.4.0', vue: '3.5.13', vitest: '3.2.4' },
            installed: { 'bm3d-viewer': '1.1.3', vue: '3.5.13' }
        });
        expect(staleInstalls(root)).toEqual([
            'bm3d-viewer: 1.1.3 installed, the lockfile has 1.4.0',
            'vitest: not installed, the lockfile has 3.2.4'
        ]);
    });

    it('passes a tree that matches the lockfile', () => {
        const root = project({ deps: { vue: '^3.5.0' }, locked: { vue: '3.5.13' }, installed: { vue: '3.5.13' } });
        expect(staleInstalls(root)).toEqual([]);
    });

    it('tells a tree with no page of WebSfM, also when its folder is there', () => {
        const root = project({});
        expect(missingWebsfm(root)).toContain('websfm-hub');
        fs.mkdirSync(path.join(root, WEBSFM_DIST), { recursive: true });
        expect(missingWebsfm(root)).toContain('index.html is missing');
        fs.writeFileSync(path.join(root, WEBSFM_DIST, 'index.html'), '');
        expect(missingWebsfm(root)).toBeNull();
    });

    it('holds for this tree, which webpack builds from', () => {
        expect(staleInstalls(ROOT)).toEqual([]);
        expect(fs.readFileSync(path.join(ROOT, 'webpack.config.js'), 'utf8')).toMatch(/staleInstalls\(__dirname\)/);
    });
});
