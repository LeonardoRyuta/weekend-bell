// OpenZeppelin Channels (the hosted OZ Relayer + Channels plugin) called straight from the browser.
//
//   GET  {base}/gen                       -> 201 { apiKey }      (free testnet key, no login, CORS ok)
//   POST {base}  Bearer <key>  { params: { func, auth } }  -> Soroban call, Channels picks a
//        channel account as source, re-simulates in enforce mode, fee-bumps and waits.
//   POST {base}  Bearer <key>  { params: { xdr } }          -> fee-bumps a signed classic envelope.
//   -> { success: true, data: { transactionId, hash, status } }
//   -> { success: false, data: { code, details }, error: "..." }
//
// The key is cached per browser in localStorage. Testnet only: the mainnet /gen needs a login.

export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const CHANNELS_KEY_STORE = 'weekend-bell.channels.v1';

/** Why a submission did not go through, in groups the app can act on. */
export type ChannelsFailure =
  /** Channels can't be reached or refuses this browser (CORS, 5xx, rate limit, budget). Fall back to self-paid. */
  | 'unavailable'
  /** The signed auth did not validate in the enforce simulation (often: the price moved after signing). */
  | 'auth'
  /** The contract itself rejected the call (Error(Contract, #n)) or the inputs were invalid. */
  | 'rejected'
  /** It landed on chain and failed there (fee was paid by Channels). */
  | 'onchain';

export class ChannelsError extends Error {
  constructor(
    message: string,
    readonly failure: ChannelsFailure,
    readonly code?: string,
    readonly hash?: string,
    /** Raw text from Channels, for mapping contract errors. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'ChannelsError';
  }
}

export interface ChannelsResult {
  hash: string;
  status?: string;
  transactionId?: string;
}

export interface ChannelsOptions {
  baseUrl: string;
  store?: KeyStore | null;
  fetchFn?: typeof fetch;
  /** Per-request timeout. Channels waits for confirmation, which took 5–12 s in the spike. */
  timeoutMs?: number;
  /** Injected so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

/** Error codes that mean "this key or this service won't take it right now". */
const UNAVAILABLE_CODES = new Set(['UNAUTHORIZED', 'FEE_LIMIT_EXCEEDED', 'POOL_CAPACITY', 'RATE_LIMITED', 'TOO_MANY_REQUESTS']);
/** Codes after which a fresh key may help. */
const REKEY_CODES = new Set(['UNAUTHORIZED', 'FEE_LIMIT_EXCEEDED']);

interface RawBody {
  success?: boolean;
  data?: { hash?: string; status?: string; transactionId?: string; code?: string; details?: unknown; message?: string } | null;
  error?: string;
  message?: string;
  code?: string;
}

export function classify(status: number, body: RawBody | null): { failure: ChannelsFailure; code?: string; text: string; hash?: string } {
  const code = body?.data?.code ?? body?.code ?? (typeof body?.error === 'string' && /^[A-Z_]+$/.test(body.error) ? body.error : undefined);
  const details = body?.data?.details ? JSON.stringify(body.data.details) : '';
  const text = [body?.error, body?.message, body?.data?.message, details].filter(Boolean).join(' ') || `HTTP ${status}`;
  const hash = typeof body?.data?.hash === 'string' ? body.data.hash : undefined;
  if (status === 401 || status === 403 || status === 429 || status >= 500 || (code && UNAVAILABLE_CODES.has(code))) {
    return { failure: 'unavailable', code: code ?? `HTTP_${status}`, text };
  }
  if (code === 'ONCHAIN_FAILED') return { failure: 'onchain', code, text, hash };
  if (/Error\(Contract, #\d+\)/.test(text)) return { failure: 'rejected', code, text };
  if (code === 'SIMULATION_SIGNED_AUTH_VALIDATION_FAILED' || /Error\(Auth,/.test(text)) return { failure: 'auth', code, text };
  return { failure: 'rejected', code, text };
}

const FRIENDLY: Record<ChannelsFailure, string> = {
  unavailable: 'The fee sponsor (OpenZeppelin Channels) is busy or unreachable right now.',
  auth: 'The price moved while signing.',
  rejected: 'The network rejected this transaction.',
  onchain: 'The transaction failed on the ledger.',
};

export class ChannelsClient {
  private readonly base: string;
  private readonly store: KeyStore | null;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private minting: Promise<string> | null = null;

  constructor(opts: ChannelsOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.store = opts.store ?? null;
    this.fetchFn = opts.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** The cached key, or a freshly minted one. Never logged. */
  async key(forceNew = false): Promise<string> {
    if (!forceNew) {
      const cached = this.store?.getItem(CHANNELS_KEY_STORE);
      if (cached) return cached;
    }
    if (!this.minting) {
      this.minting = this.mint().finally(() => {
        this.minting = null;
      });
    }
    return this.minting;
  }

  private async mint(): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/gen`, { method: 'GET' });
    } catch {
      throw new ChannelsError(FRIENDLY.unavailable, 'unavailable', 'NETWORK');
    }
    const body = (await res.json().catch(() => null)) as { apiKey?: string; data?: { apiKey?: string } } | null;
    const k = body?.apiKey ?? body?.data?.apiKey;
    if (!res.ok || typeof k !== 'string' || !k) throw new ChannelsError(FRIENDLY.unavailable, 'unavailable', `GEN_${res.status}`);
    this.store?.setItem(CHANNELS_KEY_STORE, k);
    return k;
  }

  /** Forget the cached key (e.g. after UNAUTHORIZED). */
  forgetKey(): void {
    this.store?.removeItem(CHANNELS_KEY_STORE);
  }

  /** A Soroban contract call: host function + signed auth entries (base64 XDR). */
  submitSoroban(func: string, auth: string[]): Promise<ChannelsResult> {
    return this.post({ func, auth });
  }

  /** A fully signed classic envelope (base64 XDR); Channels wraps it in a fee bump. */
  submitXdr(xdr: string): Promise<ChannelsResult> {
    return this.post({ xdr });
  }

  private async post(params: Record<string, unknown>): Promise<ChannelsResult> {
    let rekeyed = false;
    let backedOff = false;
    for (;;) {
      const key = await this.key();
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), this.timeoutMs) : null;
      let res: Response;
      try {
        res = await this.fetchFn(this.base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({ params }),
          signal: ctrl?.signal,
        });
      } catch {
        throw new ChannelsError(FRIENDLY.unavailable, 'unavailable', 'NETWORK');
      } finally {
        if (timer) clearTimeout(timer);
      }
      const body = (await res.json().catch(() => null)) as RawBody | null;
      if (res.ok && body?.success === true && typeof body.data?.hash === 'string') {
        return { hash: body.data.hash, status: body.data.status, transactionId: body.data.transactionId };
      }
      const c = classify(res.status, body);
      if (c.failure === 'unavailable') {
        // One fresh key for auth/budget problems, one short back-off for rate limits; then give up.
        if (!rekeyed && (res.status === 401 || res.status === 403 || (c.code && REKEY_CODES.has(c.code)))) {
          rekeyed = true;
          this.forgetKey();
          continue;
        }
        if (!backedOff && (res.status === 429 || c.code === 'POOL_CAPACITY')) {
          backedOff = true;
          await this.sleep(2500);
          continue;
        }
      }
      throw new ChannelsError(FRIENDLY[c.failure], c.failure, c.code, c.hash, c.text);
    }
  }
}
