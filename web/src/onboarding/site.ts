// Where the app is served from and which deployment a first-time visitor lands on.
// Local dev serves at "/" and keeps the main deployment as the default. The hosted site
// (GitHub Pages under /weekend-bell/) lands on the always-tradeable sandbox instead.
import type { DeploymentName } from '../lib/client';

/** Joins the Vite base ("/" or "/weekend-bell/") with a public file name. */
export function publicUrl(file: string, base: string = import.meta.env.BASE_URL): string {
  const b = base.endsWith('/') ? base : `${base}/`;
  return `${b}${file.replace(/^\/+/, '')}`;
}

/** VITE_DEFAULT_DEPLOYMENT wins; otherwise a sub-path build (hosted) defaults to the sandbox. */
export function defaultDeployment(env: { VITE_DEFAULT_DEPLOYMENT?: string; BASE_URL?: string } = import.meta.env): DeploymentName {
  const v = env.VITE_DEFAULT_DEPLOYMENT;
  if (v === 'main' || v === 'sandbox' || v === 'demo') return v;
  return env.BASE_URL && env.BASE_URL !== '/' ? 'sandbox' : 'main';
}

/**
 * If the visitor gave no ?deployment= and no ?mock=, returns the search string that selects the
 * default deployment (or null when nothing needs to change).
 */
export function entrySearch(search: string, fallback: DeploymentName): string | null {
  const p = new URLSearchParams(search);
  if (p.has('deployment') || p.has('mock') || fallback === 'main') return null;
  p.set('deployment', fallback);
  return `?${p.toString()}`;
}

/** Link to a deployment's market list, e.g. "/weekend-bell/?deployment=main#/". */
export function deploymentHref(name: DeploymentName, base: string = import.meta.env.BASE_URL): string {
  return `${publicUrl('', base)}?deployment=${name}#/`;
}

export function mockHref(base: string = import.meta.env.BASE_URL): string {
  return `${publicUrl('', base)}?mock=1#/`;
}
