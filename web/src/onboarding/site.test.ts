import { describe, expect, it } from 'vitest';
import { defaultDeployment, deploymentHref, entrySearch, mockHref, publicUrl } from './site';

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
