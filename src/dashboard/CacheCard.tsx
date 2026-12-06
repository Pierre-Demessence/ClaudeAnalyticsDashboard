import type { Activity, DayFlushes } from '@/core/activity';

import { formatPercent, formatUsd, formatUsdShort } from '@/dashboard/format';
import { formatSessionDay } from '@/dashboard/sessionsData';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import { CACHE_REFERENCE, cacheDayLabel, cacheScale, cacheTop, labelStep, usesDayLabels } from '@/dashboard/tokensData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/tokens.css';

/** A day reading less of its input from cache than this is flagged. */
const POOR_SHARE = 0.8;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "3 flushes: 1 after a pause, 2 mid-conversation", then "$1.20 extra" on its own line; one kind is named without a count. */
function flushText({ extra, idleGap, noGap }: DayFlushes): string {
  const kinds = [idleGap > 0 && `${idleGap} after a pause`, noGap > 0 && `${noGap} mid-conversation`].filter(Boolean);
  const count = plural(idleGap + noGap, 'flush', 'flushes');
  return `${kinds.length > 1 ? `${count}: ${kinds.join(', ')}` : `${count} ${idleGap > 0 ? 'after a pause' : 'mid-conversation'}`}\n${formatUsd(extra)} extra`;
}

/** Cache use over the range, or this week, and the cache-read share per day (per weekly window for a long range). */
export function CacheCard({ cache, range }: { cache: Activity['cache']; range?: string }) {
  const { bucket, daily, week } = cache;
  const tip = useTip();
  const scope = range ? 'in this range' : 'this week';
  const unit = bucket === 'week' ? 'weekly window' : 'day';
  const bucketText = (day: string) => (bucket === 'week' ? `Week of ${formatSessionDay(day)}` : formatSessionDay(day));
  const hasDaily = daily.some(d => d.readShare !== undefined);
  const flushTotals = daily.reduce((sum, d) => ({ count: sum.count + (d.flushes ? d.flushes.idleGap + d.flushes.noGap : 0), extra: sum.extra + (d.flushes?.extra ?? 0) }), { count: 0, extra: 0 });
  const short = usesDayLabels(daily.length, bucket);
  const { low, ticks } = cacheScale(daily.flatMap(d => (d.readShare === undefined ? [] : [d.readShare])));
  const top = (share: number) => cacheTop(share, low);
  const x = (index: number) => (index + 0.5) / daily.length * 100;
  // A day without usage breaks the line instead of joining its neighbours.
  const segments: string[][] = [[]];
  daily.forEach((d, index) => {
    if (d.readShare === undefined)
      segments.push([]);
    else
      segments.at(-1)!.push(`${x(index)},${top(d.readShare)}`);
  });
  const step = labelStep(daily.length, bucket);
  // The range is in the title row; only a chart that is not the range's own days says its span.
  const subtitle = !range ? 'last 14 days' : bucket === 'week' ? 'per weekly window' : undefined;

  return (
    <section className="card cache-card">
      <div className="card-head">
        <h2>Cache efficiency</h2>
        {subtitle && <span className="card-subtitle">{subtitle}</span>}
        <InfoTip label="About the cache chart">Drops mean long pauses (the cache lasts 5 minutes) or resumed conversations.</InfoTip>
      </div>
      {week
        ? (
            <div className="cache-tiles">
              <Tile foot={scope} label="Input from cache" value={formatPercent(week.readShare * 100)} />
              <Tile
                foot="versus no cache"
                hint="What cache reads saved, after paying for cache writes."
                label="Saved"
                value={formatUsdShort(week.saved)}
              />
              <Tile
                foot={range ? 'of the range' : 'of the week'}
                hint="High when the cache often expired between turns."
                label="Cost on cache writes"
                value={formatPercent(week.writeCostShare * 100)}
              />
              <Tile
                foot={flushTotals.count > 0 ? `${formatUsd(flushTotals.extra)} extra` : 'none'}
                hint="Turns that rewrote the cache instead of reading it."
                label="Cache flushes"
                value={String(flushTotals.count)}
              />
            </div>
          )
        : <p className="empty">{range ? 'No usage in this range.' : 'No usage this week yet.'}</p>}
      {hasDaily && (
        <>
          <div className="cache-plot" role="img" aria-label={`Share of input read from the cache per ${unit}${range ? '' : ', last 14 days'}`}>
            <div className="cache-area">
              {ticks.map(share => (
                <span className="cache-tick" key={share} style={{ top: `${top(share)}%` }}>{formatPercent(share * 100)}</span>
              ))}
              <span className="cache-reference" style={{ top: `${top(CACHE_REFERENCE)}%` }} />
              <svg aria-hidden="true" className="cache-line" preserveAspectRatio="none" viewBox="0 0 100 100">
                {segments.filter(points => points.length > 1).map(points => <polyline key={points[0]} points={points.join(' ')} />)}
              </svg>
              {daily.map((d, index) => {
                const poor = d.readShare !== undefined && d.readShare < POOR_SHARE;
                const label = cacheDayLabel(d.day, short);
                const flushes = d.flushes ? `\n${flushText(d.flushes)}` : '';
                return (
                  <span
                    className="cache-col"
                    key={d.day}
                    style={{ left: `${index / daily.length * 100}%`, width: `${100 / daily.length}%` }}
                    {...tip(
                      <>
                        <strong>{bucketText(d.day)}</strong>
                        {`\n${d.readShare === undefined ? 'No usage' : `${formatPercent(d.readShare * 100)} of input from cache`}${flushes}`}
                      </>,
                    )}
                  >
                    {d.readShare !== undefined && (
                      <>
                        <span className={poor ? 'cache-dot poor' : 'cache-dot'} style={{ top: `${top(d.readShare)}%` }} />
                        {poor && <span className="cache-value" style={{ top: `${top(d.readShare)}%` }}>{formatPercent(d.readShare * 100)}</span>}
                      </>
                    )}
                    {index % step === 0 && <span className={short && index % 2 === 1 ? 'cache-day alt' : 'cache-day'}>{label}</span>}
                  </span>
                );
              })}
            </div>
          </div>
          <ul className="legend cache-legend">
            <li>
              <span className="cache-key cache-key-dot" />
              {`share of input read from cache, per ${unit}`}
            </li>
            <li>
              <span className="cache-key cache-key-poor" />
              {`under ${POOR_SHARE * 100}%: poor caching that ${unit}`}
            </li>
            <li>
              <span className="cache-key cache-key-reference" />
              90% reference
            </li>
          </ul>
        </>
      )}
    </section>
  );
}
