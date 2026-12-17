import { countdown, nyStamp } from '../lib/format';
import { weekendWindow } from '../lib/nytime';

/** The weekend as a single line: Friday's closing bell to Monday's opening bell. */
export function WeekendClock({ now }: { now: number }) {
  const w = weekendWindow(new Date(now));
  const start = w.fridayClose.getTime();
  const end = w.mondayBell.getTime();
  const span = end - start;
  const at = (t: number) => `${Math.min(100, Math.max(0, ((t - start) / span) * 100))}%`;
  const cutoff = w.sundayCutoff.getTime();
  const inside = w.inWeekend;

  return (
    <section className="clock" aria-label="Weekend timeline in New York time">
      <div className="clock-head">
        <h1 className="display">
          {inside ? 'The stock market is closed.' : 'Stocks close Friday at 16:00.'}
          <br />
          <span className="display-sub">{inside ? 'Trade where it opens on Monday.' : 'Trade where they open on Monday.'}</span>
        </h1>
        <div className="clock-count">
          <span className="clock-count-n">{countdown((inside ? end : start) - now)}</span>
          <span className="clock-count-l">{inside ? 'until the Monday bell' : 'until Friday’s closing bell, when new markets open'}</span>
        </div>
      </div>
      <div className="track" role="img" aria-label={`Friday close ${nyStamp(w.fridayClose)}, trading cutoff ${nyStamp(w.sundayCutoff)}, Monday bell ${nyStamp(w.mondayBell)}`}>
        <div className="track-bar">
          <div className="track-trade" style={{ width: at(cutoff) }} />
          <div className="track-quiet" style={{ left: at(cutoff), right: 0 }} />
          {inside && <div className="track-now" style={{ left: at(now) }} title="Now" />}
        </div>
        <div className="track-ticks">
          <div className="tick-label" style={{ left: '0%' }}>
            <strong>Friday 16:00</strong>
            <span>closing price recorded</span>
          </div>
          <div className="tick-label tick-mid" style={{ left: at(cutoff) }}>
            <strong>Sunday 18:00</strong>
            <span>trading stops as futures reopen</span>
          </div>
          <div className="tick-label tick-end" style={{ left: '100%' }}>
            <strong>Monday 09:30:00.000</strong>
            <span>signed opening price settles every market</span>
          </div>
        </div>
      </div>
    </section>
  );
}
