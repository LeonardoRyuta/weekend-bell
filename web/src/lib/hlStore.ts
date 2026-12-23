// One live Hyperliquid price per coin, shared by every view: 1-minute candles backfilled with
// candleSnapshot, then ticks over the public websocket (trades + candle channels). If the socket
// can't be used, it falls back to polling candleSnapshot every 4 s. Paused while the tab is hidden.
// Practice prices only: live weekend markets settle on Pyth, which the browser never fetches.

import { useSyncExternalStore } from 'react';
import { fetchCandles, type Candle } from './hl';

export const HL_WS_URL = 'wss://api.hyperliquid.xyz/ws';
/** How far back the chart reaches (the longest practice round plus its run-up). */
export const BACKFILL_MS = 60 * 60_000;
/** The fastest views re-render on a tick. */
const TICK_MS = 750;

export interface HlLive {
  /** Latest trade (or candle close), or null before the first answer. */
  price: number | null;
  /** 1-minute candles, oldest first; the last one moves with each tick. */
  candles: Candle[];
  /** When the last good answer came (ms). */
  at: number | null;
  /** True after a few failed reads in a row and no socket: we never invent a price. */
  down: boolean;
  /** 'ws' while the socket streams, 'poll' on the fallback. */
  via: 'ws' | 'poll' | null;
}

const EMPTY: HlLive = { price: null, candles: [], at: null, down: false, via: null };

/** Folds one tick into the candle list (pure; tested in hlStore.test.ts). */
export function applyTick(candles: Candle[], px: number, at: number): Candle[] {
  if (!(px > 0) || !Number.isFinite(at)) return candles;
  const t = Math.floor(at / 60_000) * 60_000;
  const last = candles[candles.length - 1];
  if (last && last.t === t) return [...candles.slice(0, -1), { ...last, c: px }];
  if (last && last.t > t) return candles;
  return [...candles, { t, T: t + 59_999, c: px }].slice(-180);
}

/** Merges a fresh snapshot with the ticks we already have: newer ticks win the last minute. */
export function mergeCandles(old: Candle[], fresh: Candle[]): Candle[] {
  if (!fresh.length) return old;
  const byT = new Map<number, Candle>();
  for (const c of fresh) byT.set(c.t, c);
  const lastFresh = fresh[fresh.length - 1].t;
  for (const c of old) if (c.t > lastFresh) byT.set(c.t, c);
  return [...byT.values()].sort((a, b) => a.t - b.t).slice(-180);
}

/** Replaces (or adds) one candle by its open time, keeping the rest of the history. */
export function upsertCandle(candles: Candle[], c: Candle): Candle[] {
  const i = candles.findIndex((x) => x.t === c.t);
  if (i >= 0) return [...candles.slice(0, i), c, ...candles.slice(i + 1)];
  return [...candles, c].sort((a, b) => a.t - b.t).slice(-180);
}

/** One coin's live price: backfill, socket, polling fallback (exported for tests; views use useHlLive). */
export class CoinFeed {
  state: HlLive = EMPTY;
  private subs = new Set<() => void>();
  private ws: WebSocket | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private resync: ReturnType<typeof setInterval> | null = null;
  private fails = 0;
  private wsFails = 0;
  private offVis: (() => void) | null = null;
  constructor(private coin: string) {}

  subscribe = (cb: () => void) => {
    this.subs.add(cb);
    if (this.subs.size === 1) this.start();
    return () => {
      this.subs.delete(cb);
      if (this.subs.size === 0) this.stop();
    };
  };
  get = () => this.state;

  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private lastNotify = 0;

  /** Updates the state; views hear about it at most every TICK_MS (busy coins trade many times a second). */
  private set(s: Partial<HlLive>) {
    this.state = { ...this.state, ...s };
    if (this.notifyTimer) return;
    const wait = Math.max(0, this.lastNotify + TICK_MS - Date.now());
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.lastNotify = Date.now();
      for (const cb of this.subs) cb();
    }, wait);
  }

  private async backfill() {
    try {
      const now = Date.now();
      const fresh = await fetchCandles(this.coin, now - BACKFILL_MS, now + 60_000);
      this.fails = 0;
      const candles = mergeCandles(this.state.candles, fresh);
      const last = candles[candles.length - 1];
      // A socket tick newer than the snapshot keeps its price.
      const price = this.state.via === 'ws' && this.state.at && this.state.at > (last?.t ?? 0) && this.state.price ? this.state.price : (last?.c ?? null);
      this.set({ candles, price, at: Date.now(), down: !last });
    } catch {
      this.fails++;
      if (this.fails >= 3 && this.state.via !== 'ws') this.set({ down: true });
    }
  }

  private start() {
    if (typeof document === 'undefined') return;
    const vis = () => {
      if (document.visibilityState === 'hidden') this.pause();
      else this.resume();
    };
    document.addEventListener('visibilitychange', vis);
    this.offVis = () => document.removeEventListener('visibilitychange', vis);
    this.resume();
  }

  private resume() {
    if (this.resync) return;
    void this.backfill();
    this.openSocket();
    // A snapshot every 30 s keeps the candles honest whatever the socket did.
    this.resync = setInterval(() => void this.backfill(), 30_000);
  }

  private pause() {
    if (this.resync) clearInterval(this.resync);
    this.resync = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private stop() {
    this.pause();
    this.offVis?.();
    this.offVis = null;
  }

  private startPolling() {
    if (this.poll) return;
    this.set({ via: 'poll' });
    this.poll = setInterval(() => void this.backfill(), 4000);
  }

  private openSocket() {
    if (typeof WebSocket === 'undefined' || this.wsFails >= 3) return this.startPolling();
    let ws: WebSocket;
    try {
      ws = new WebSocket(HL_WS_URL);
    } catch {
      this.wsFails++;
      return this.startPolling();
    }
    this.ws = ws;
    let opened = false;
    // No answer in 5 s: poll instead (the socket may still come up later).
    const slow = setTimeout(() => !opened && this.startPolling(), 5000);
    ws.onopen = () => {
      opened = true;
      clearTimeout(slow);
      ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: this.coin } }));
      ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: this.coin, interval: '1m' } }));
      if (this.poll) clearInterval(this.poll);
      this.poll = null;
      this.wsFails = 0;
      this.set({ via: 'ws', down: false });
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as { channel?: string; data?: unknown };
        if (msg.channel === 'trades' && Array.isArray(msg.data)) {
          let candles = this.state.candles;
          let price = this.state.price;
          let at = this.state.at ?? 0;
          for (const t of msg.data as { px?: string; time?: number }[]) {
            const px = Number(t.px);
            const time = Number(t.time);
            if (!(px > 0) || !Number.isFinite(time)) continue;
            candles = applyTick(candles, px, time);
            if (time >= at) {
              price = px;
              at = time;
            }
          }
          this.set({ candles, price, at: Date.now(), down: false });
        } else if (msg.channel === 'candle' && msg.data && typeof msg.data === 'object') {
          const c = msg.data as { t?: number; T?: number; c?: string };
          const px = Number(c.c);
          const t = Number(c.t);
          if (px > 0 && Number.isFinite(t)) this.set({ candles: upsertCandle(this.state.candles, { t, T: Number(c.T) || t + 59_999, c: px }), at: Date.now() });
        }
      } catch {
        /* ignore a malformed frame */
      }
    };
    ws.onclose = () => {
      clearTimeout(slow);
      if (this.ws !== ws) return; // paused or replaced on purpose
      this.ws = null;
      this.wsFails++;
      this.startPolling();
      // Try the socket again in a while.
      setTimeout(() => this.subs.size > 0 && !this.ws && this.resync && this.openSocket(), 15_000);
    };
    ws.onerror = () => ws.close();
  }
}

const feeds = new Map<string, CoinFeed>();
const feedFor = (coin: string) => {
  let f = feeds.get(coin);
  if (!f) feeds.set(coin, (f = new CoinFeed(coin)));
  return f;
};

const noop = () => () => undefined;
const empty = () => EMPTY;

/** The live price for a coin (undefined: idle). */
export function useHlLive(coin: string | undefined): HlLive {
  const f = coin ? feedFor(coin) : null;
  return useSyncExternalStore(f ? f.subscribe : noop, f ? f.get : empty, f ? f.get : empty);
}

/** Candles from `sinceMs` on, as chart points. */
export const pointsSince = (candles: Candle[], sinceMs: number) => candles.filter((c) => c.T >= sinceMs).map((c) => ({ t: Math.min(c.T, Date.now()), v: c.c }));
