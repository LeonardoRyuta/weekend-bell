// Who reads the weekend mark on testnet, with the ids and txs to check it.
// Source: contracts/weekend-guard/deployment.testnet.json (public chain data).

import type { Deployments } from '../lib/types';

export const REPO_URL = 'https://github.com/LeonardoRyuta/weekend-bell';
export const ORACLE_DOC_URL = `${REPO_URL}/blob/main/docs/ORACLE.md`;
export const GUARD_README_URL = `${REPO_URL}/tree/main/contracts/weekend-guard`;

/** Weekend Guard: a SEP-40 oracle for lenders. Its set_mark_oracle points at the live Weekend Bell contract below. */
export const GUARD_ID = 'CBHKP3SA52PUZVMQOWURMHXOS6VB4XXLMGVF4QXXRS7PFUYJZZTVHRBT';
/** The Weekend Bell contract the guard reads (guard.markOracle): the live (v3) deployment, never the practice sandbox. */
export const GUARD_READS = 'CBY7KWF4AZPOCT2GSEPBWLUMMNUFTRMHEN2DLEFTCWEIOZ6XQRK2SZ6D';
/** Demo lender: values wbTSLA collateral at the guard's price, 50% LTV. */
export const LENDER_ID = 'CDNZHUSMHCZVSU4WAM33RC7CFUDSNDQW7MAEFGGGQKLYP4A5OCTTMDNS';
export const LENDER_BORROW_TX = 'dda81b52e4faac5f3e32e2fc6025840b7968ec33fd0450a56267a6bac3d5c1ca';

/**
 * Weekend Guard v2 (contracts/weekend-guard/deployment.v2.testnet.json): Hold mode, the instance a
 * Blend v2 pool on testnet uses as its oracle. Assets are stock tokens keyed by address.
 */
export const GUARD_V2 = {
  id: 'CCIMYFD65BWZUU7W3J74MAHGOQDZZ4CKVREPF725S3CE2F3IUZ5JXQV5',
  blendPool: 'CDSZ2MMAW4TR2XCOGRCZ4D3XQ7Q74UPOV3VOSIX4CY3NHYJOI2T43HTZ',
  assets: [
    { symbol: 'TSLA', code: 'wbTSLA', token: 'CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG' },
    { symbol: 'QQQ', code: 'wbQQQ', token: 'CBLHIELTISSFXXBH255DCUCJZELMU453ZGDF2XL4DES6AMLIRYYV35J5' },
    { symbol: 'VOO', code: 'wbVOO', token: 'CB3SYRETVKHQPSNKDYKMVUTWPU3OWAYWNEA557YOIJVDOWCX3H2EFDA6' },
  ],
} as const;

/** The guard contract id from the deployments file (weekendGuard: "C…" or { contractId }), else the known one. */
export function guardIdOf(d: Deployments | undefined): string {
  const g = (d as unknown as Record<string, unknown> | undefined)?.weekendGuard;
  if (typeof g === 'string' && g.startsWith('C')) return g;
  const id = (g as { contractId?: unknown } | undefined)?.contractId;
  return typeof id === 'string' && id.startsWith('C') ? id : GUARD_ID;
}

/** Does the guard read this contract? (Only the live deployment.) */
export const guardReads = (contractId: string) => contractId === GUARD_READS;
