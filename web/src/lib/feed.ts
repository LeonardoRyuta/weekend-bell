// One poller per data source, shared by every view that shows it.
//
// The first subscriber starts it, the last one stops it. It refreshes every `intervalMs` while the
// tab is visible, pauses while the tab is hidden, and refreshes at once when the tab comes back if
// the data is older than the interval. Refreshes in flight are shared. Tested in feed.test.ts.

export interface FeedState<T> {
  value: T | null;
  error: string | null;
  /** When value was last read (ms), 0 before the first read. */
  at: number;
}

export interface Visibility {
  hidden(): boolean;
  onChange(cb: () => void): () => void;
}

export interface FeedOptions {
  intervalMs?: number;
  now?: () => number;
  visibility?: Visibility;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export const documentVisibility: Visibility = {
  hidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onChange: (cb) => {
    if (typeof document === 'undefined') return () => undefined;
    document.addEventListener('visibilitychange', cb);
    return () => document.removeEventListener('visibilitychange', cb);
  },
};

export class Feed<T> {
  private state: FeedState<T> = { value: null, error: null, at: 0 };
  private subs = new Set<() => void>();
  private timer: unknown = null;
  private inflight: Promise<T | null> | null = null;
  private offVis: (() => void) | null = null;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private readonly vis: Visibility;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  constructor(
    private load: () => Promise<T>,
    opts: FeedOptions = {},
  ) {
    this.intervalMs = opts.intervalMs ?? 15_000;
    this.now = opts.now ?? Date.now;
    this.vis = opts.visibility ?? documentVisibility;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  getState = (): FeedState<T> => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    if (this.subs.size === 1) this.start();
    return () => {
      this.subs.delete(cb);
      if (this.subs.size === 0) this.stop();
    };
  };

  /** Reads now (sharing a read in flight). Resolves with the new value, or null if it failed. */
  refresh = (): Promise<T | null> => {
    if (this.inflight) return this.inflight;
    const p = this.load().then(
      (value) => {
        this.set({ value, error: null, at: this.now() });
        return value;
      },
      (e: unknown) => {
        this.set({ ...this.state, error: e instanceof Error ? e.message : String(e) });
        return null;
      },
    );
    this.inflight = p.finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  };

  /** The value if read within maxAgeMs, else a fresh read. */
  async latest(maxAgeMs: number): Promise<T> {
    if (this.state.value !== null && this.now() - this.state.at < maxAgeMs) return this.state.value;
    const v = await this.refresh();
    if (v === null) throw new Error(this.state.error ?? 'read failed');
    return v;
  }

  private set(s: FeedState<T>) {
    this.state = s;
    for (const cb of this.subs) cb();
  }

  private start() {
    this.offVis = this.vis.onChange(() => {
      if (this.vis.hidden()) return this.clear();
      if (this.now() - this.state.at >= this.intervalMs) void this.refresh();
      this.schedule();
    });
    if (this.now() - this.state.at >= this.intervalMs || this.state.value === null) void this.refresh();
    this.schedule();
  }

  private stop() {
    this.clear();
    this.offVis?.();
    this.offVis = null;
  }

  private clear() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private schedule() {
    this.clear();
    if (this.vis.hidden()) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (this.vis.hidden() || this.subs.size === 0) return;
      void this.refresh().finally(() => this.subs.size > 0 && this.schedule());
    }, this.intervalMs);
  }
}
