import { countdown } from '../lib/format';
import { localTime, nextRun, scheduleText, settleTimes } from '../lib/rolling';
import type { MarketSnapshot, RollingSchedule } from '../lib/types';

/** The next keeper run that settles a round, among rounds not yet settled. */
export function nextSettle(markets: MarketSnapshot[] | null, schedule: RollingSchedule | undefined): { priceAt: number; settleRun: number } | null {
  const open = (markets ?? []).filter((s) => s.market.status === 'Open').map((s) => settleTimes(s.market, schedule));
  if (!open.length) return null;
  return open.reduce((a, b) => (b.settleRun < a.settleRun ? b : a));
}

function When({ at, now, late }: { at: number; now: number; late: string }) {
  return (
    <dd>
      {localTime(at)}{' '}
      <span className="muted small">{at > now ? `in ${countdown(at - now)}` : late}</span>
    </dd>
  );
}

/**
 * Rolling sandbox: how a practice round works (buy, wait up to 30 min, claim), the keeper's
 * schedule, and countdowns to the next settle and the next new round. Times in the viewer's zone.
 */
export function PracticeSchedule({ markets, now, schedule }: { markets: MarketSnapshot[] | null; now: number; schedule: RollingSchedule | undefined }) {
  const settle = nextSettle(markets, schedule);
  const newRound = nextRun(now, schedule);
  const cycle = Math.round((schedule?.cycleSecs ?? 1800) / 60);
  return (
    <section className="panel practice-sched" aria-labelledby="ps-h">
      <h2 id="ps-h">How a practice round works</h2>
      <ol className="practice-steps">
        <li>
          <strong>Buy</strong>
          <span>Pick a range on any round that is trading.</span>
        </li>
        <li>
          <strong>Wait up to {cycle} min</strong>
          <span>Trading stops 5 minutes before the settle time, then a test-signed price settles the round.</span>
        </li>
        <li>
          <strong>Claim</strong>
          <span>Open the settled round and press Claim if your range won.</span>
        </li>
      </ol>
      <dl className="practice-times">
        <div>
          <dt>Next settle</dt>
          {settle ? <When at={settle.settleRun} now={now} late="due now (the run can start a few minutes late)" /> : <dd className="muted">no round waiting</dd>}
        </div>
        <div>
          <dt>Next new round opens</dt>
          <When at={newRound} now={now} late="now" />
        </div>
        <div>
          <dt>Schedule</dt>
          <dd className="small">{scheduleText(schedule, now)}</dd>
        </div>
      </dl>
      <p className="muted small">
        Times are in your time zone. A keeper on GitHub Actions settles due rounds and opens new ones at each run; GitHub can start
        a run a few minutes late.
      </p>
    </section>
  );
}
