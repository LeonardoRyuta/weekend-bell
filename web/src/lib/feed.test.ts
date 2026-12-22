import { describe, expect, it } from 'vitest';
import { Feed, type Visibility } from './feed';

/** Manual timers and a manual clock. */
function harness() {
  let clock = 0;
  let timers: { fn: () => void; at: number; id: number }[] = [];
  let nextId = 1;
  let hidden = false;
  const visCbs = new Set<() => void>();
  const visibility: Visibility = { hidden: () => hidden, onChange: (cb) => (visCbs.add(cb), () => visCbs.delete(cb)) };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return {
    opts: {
      now: () => clock,
      visibility,
      setTimer: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.push({ fn, at: clock + ms, id });
        return id;
      },
      clearTimer: (id: unknown) => void (timers = timers.filter((t) => t.id !== id)),
      intervalMs: 15_000,
    },
    async advance(ms: number) {
      clock += ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= clock);
        if (!due.length) break;
        timers = timers.filter((t) => t.at > clock);
        for (const t of due) t.fn();
        await flush();
      }
      await flush();
    },
    setHidden: async (h: boolean) => {
      hidden = h;
      for (const cb of visCbs) cb();
      await flush();
    },
    pending: () => timers.length,
    flush,
  };
}

describe('Feed', () => {
  it('one poller for many subscribers: one read on load, then one per interval', async () => {
    const h = harness();
    let reads = 0;
    const feed = new Feed(async () => ++reads, h.opts);
    const offs = [feed.subscribe(() => undefined), feed.subscribe(() => undefined), feed.subscribe(() => undefined)];
    await h.flush();
    expect(reads).toBe(1);
    expect(feed.getState().value).toBe(1);
    await h.advance(15_000);
    expect(reads).toBe(2);
    await h.advance(15_000);
    expect(reads).toBe(3);
    offs.forEach((off) => off());
    await h.advance(60_000);
    expect(reads).toBe(3);
    expect(h.pending()).toBe(0);
  });

  it('pauses while the tab is hidden and catches up when it comes back', async () => {
    const h = harness();
    let reads = 0;
    const feed = new Feed(async () => ++reads, h.opts);
    feed.subscribe(() => undefined);
    await h.flush();
    await h.setHidden(true);
    await h.advance(120_000);
    expect(reads).toBe(1);
    await h.setHidden(false);
    expect(reads).toBe(2);
    await h.advance(15_000);
    expect(reads).toBe(3);
  });

  it('shares a refresh in flight and serves a recent value without reading', async () => {
    const h = harness();
    let reads = 0;
    const feed = new Feed(async () => ++reads, h.opts);
    await Promise.all([feed.refresh(), feed.refresh(), feed.refresh()]);
    expect(reads).toBe(1);
    await h.advance(5000);
    expect(await feed.latest(20_000)).toBe(1);
    expect(reads).toBe(1);
    await h.advance(20_000);
    expect(await feed.latest(20_000)).toBe(2);
  });

  it('keeps the last value and reports the error when a read fails', async () => {
    const h = harness();
    let fail = false;
    const feed = new Feed(async () => {
      if (fail) throw new Error('down');
      return 'ok';
    }, h.opts);
    await feed.refresh();
    fail = true;
    await feed.refresh();
    expect(feed.getState()).toMatchObject({ value: 'ok', error: 'down' });
  });
});
