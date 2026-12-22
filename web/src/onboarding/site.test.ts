import { describe, expect, it } from 'vitest';
import { clockDeployment, defaultDeployment, deploymentHref, entrySearch, mockHref, publicUrl } from './site';

describe('base-path URLs', () => {
  it('joins the base with public files', () => {
    expect(publicUrl('deployments.json', '/')).toBe('/deployments.json');
    expect(publicUrl('deployments.sandbox.json', '/weekend-bell/')).toBe('/weekend-bell/deployments.sandbox.json');
    expect(publicUrl('/bell.svg', '/weekend-bell')).toBe('/weekend-bell/bell.svg');
    expect(publicUrl('', '/weekend-bell/')).toBe('/weekend-bell/');
  });

  it('links to deployments and mock mode under the base, with hash routing', () => {
    expect(deploymentHref('main', '/weekend-bell/')).toBe('/weekend-bell/?deployment=main#/');
    expect(deploymentHref('sandbox', '/')).toBe('/?deployment=sandbox#/');
    expect(mockHref('/weekend-bell/')).toBe('/weekend-bell/?mock=1#/');
  });
});

describe('default deployment', () => {
  it('local dev at "/" stays on main; a sub-path build lands on the sandbox', () => {
    expect(defaultDeployment({ BASE_URL: '/' })).toBe('main');
    expect(defaultDeployment({ BASE_URL: '/weekend-bell/' })).toBe('sandbox');
    expect(defaultDeployment({ BASE_URL: '/weekend-bell/', VITE_DEFAULT_DEPLOYMENT: 'main' })).toBe('main');
    expect(defaultDeployment({ BASE_URL: '/', VITE_DEFAULT_DEPLOYMENT: 'sandbox' })).toBe('sandbox');
    expect(defaultDeployment({ BASE_URL: '/', VITE_DEFAULT_DEPLOYMENT: 'bogus' })).toBe('main');
  });

  it('adds ?deployment= only when the visitor chose nothing', () => {
    expect(entrySearch('', 'sandbox')).toBe('?deployment=sandbox');
    expect(entrySearch('?ref=x', 'sandbox')).toBe('?ref=x&deployment=sandbox');
    expect(entrySearch('?deployment=main', 'sandbox')).toBeNull();
    expect(entrySearch('?mock=1', 'sandbox')).toBeNull();
    expect(entrySearch('', 'main')).toBeNull();
  });
});

describe('clock default', () => {
  it('lands on the weekend markets only while the stock market is shut', () => {
    // Tue 22 Dec 2026, 15:00 UTC (10:00 ET): practice.
    expect(clockDeployment(new Date('2026-12-22T15:00:00Z'), {})).toBe('sandbox');
    // Sat 26 Dec 2026: the Christmas weekend (Thu 24 Dec 13:00 ET to Mon 28 Dec 09:30 ET).
    expect(clockDeployment(new Date('2026-12-26T12:00:00Z'), {})).toBe('main');
    expect(clockDeployment(new Date('2026-12-24T18:30:00Z'), {})).toBe('main');
    // Mon 28 Dec 2026, 14:31 UTC: the bell has rung.
    expect(clockDeployment(new Date('2026-12-28T14:31:00Z'), {})).toBe('sandbox');
    expect(clockDeployment(new Date('2026-12-26T12:00:00Z'), { VITE_DEFAULT_DEPLOYMENT: 'sandbox' })).toBe('sandbox');
  });
});
