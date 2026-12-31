import { describe, it, expect } from 'vitest';
import { subdomainProblem } from './subdomain';

describe('subdomainProblem', () => {
    it.each(['abc', 'acme', 'acme-surveys', 'a1b', '123', 'ab-c--d', 'a'.repeat(63)])('takes %s', name => {
        expect(subdomainProblem(name)).toBeNull();
    });

    it.each(['', 'ab', 'a'.repeat(64), '-acme', 'acme-', 'xn--acme', 'Acme', 'a b', 'a_b', 'a.b', 'è-to'])('refuses "%s"', name => {
        expect(subdomainProblem(name)).not.toBeNull();
    });
});
