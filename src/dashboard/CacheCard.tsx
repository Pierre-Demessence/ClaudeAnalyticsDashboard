import type { CSSProperties, ReactNode } from 'react';

import type { Insights } from '@/core/insights';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { LoadedView } from '@/dashboard/history';
import type { CauseRow, HitPoint } from '@/dashboard/insightsData';
import type { Period } from '@/dashboard/usageData';

import { BarList } from '@/dashboard/BarList';
import { formatDay, formatPercent, formatUsd, formatUsdAmount, formatUsdShort } from '@/dashboard/format';
import { axisStarts, causeRows, halfStep, hitPoints, hitScale, plural, shownValues, totalCacheHit, writeTotals } from '@/dashboard/insightsData';
import { Readout } from '@/dashboard/Readout';
import { Tile } from '@/dashboard/Tile';
import { bucketLabel, bucketStarts } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import { useWidth } from '@/dashboard/useWidth';
// The charts' gridlines are those of a conversation's chart.
import '@/dashboard/conversationPage.css';
import '@/dashboard/insights.css';

interface Props {
  insights: Insights;
  view: LoadedView;
}

/** Past this many, a gap between the columns would leave nothing of them. */
const MAX_GAPPED_COLUMNS = 45;
/** Up to this many, each column has the width to center its date under it. */
const MAX_CENTERED_DATES = 8;
/** The cache hit's plot before it is measured: a phone's. */
const FALLBACK_PLOT = { height: 130, width: 280 };

/** What both charts share: a bucket per day, or per weekly window for a range too long for days. */
function periodOf({ ctx, history: { range, usage } }: LoadedView): { period: Period; rows: UsageQueryRow[]; starts: string[] } {
  const period: Period = usage.cacheByDay ? 'day' : 'week';
  const rows = usage.cacheByDay ?? usage.cacheByWeek ?? [];
  return { period, rows, starts: bucketStarts(range, ctx, period, rows) };
}

/** A gridline at `share` of the plot's height, with its figure. */
function GridLine({ base, label, share }: { base: boolean; label: string; share: number }) {
  return (
    <span aria-hidden="true" className={base ? 'chart-line base' : 'chart-line'} style={{ bottom: `${share * 100}%` }}>
      <span>{label}</span>
    </span>
  );
}

/** The dates under a chart, each at the start of its column. */
function Axis({ period, phone, starts }: { period: Period; phone: boolean; starts: readonly string[] }) {
  const dated = axisStarts(starts, period, phone);
  return (
    <div aria-hidden="true" className={starts.length > MAX_CENTERED_DATES ? 'insight-axis' : 'insight-axis few'}>
      {starts.map(start => <span key={start}>{dated.has(start) ? formatDay(start) : ''}</span>)}
    </div>
  );
}

/** The column of each bucket across the plot, the target of its tooltip. */
const columnStyle = (i: number, count: number): CSSProperties => ({ left: `${i / count * 100}%`, width: `${100 / count}%` });

/** The share of the input read from the cache: a line against "your usual", which names the buckets well under it. */
function HitPlot({ period, points, scale: { low, ticks }, usual }: { period: Period; points: readonly HitPoint[]; scale: ReturnType<typeof hitScale>; usual: number | undefined }) {
  const tip = useTip();
  const plot = useWidth();
  const shown = shownValues(points, low, { height: plot.height ?? FALLBACK_PLOT.height, width: plot.width ?? FALLBACK_PLOT.width });
  const x = (i: number) => (i + 0.5) / points.length * 100;
  const height = (share: number) => (share - low) / (1 - low);
  const y = (share: number) => (1 - height(share)) * 100;
  // A bucket without input breaks the line instead of joining its neighbours.
  const segments: { i: number; share: number }[][] = [[]];
  points.forEach(({ share }, i) => {
    if (share === undefined)
      segments.push([]);
    else
      segments.at(-1)!.push({ i, share });
  });
  const percent = (share: number) => formatPercent(share * 100);

  return (
    <div aria-label={`Share of input read from the cache per ${period}`} className="insight-plot hit-plot" role="group">
      <div className="insight-area" ref={plot.ref}>
        {ticks.map(share => <GridLine base={share === low} key={share} label={percent(share)} share={height(share)} />)}
        <svg aria-hidden="true" className="hit-line" preserveAspectRatio="none" viewBox="0 0 100 100">
          {usual !== undefined && <line className="hit-usual" x1="0" x2="100" y1={y(usual)} y2={y(usual)} />}
          {segments.filter(segment => segment.length > 1).map(segment => <polyline key={segment[0]!.i} points={segment.map(({ i, share }) => `${x(i)},${y(share)}`).join(' ')} />)}
        </svg>
        {/* A bucket alone between two gaps has no line: its dot shows it. */}
        {segments.filter(segment => segment.length === 1).map(([point]) => points[point!.i]!.value === undefined && <span className="hit-dot" key={point!.i} style={{ left: `${x(point!.i)}%`, top: `${y(point!.share)}%` }} />)}
        {points.map(({ bucket, share }, i) => (
          <span
            className="insight-column"
            key={bucket}
            style={columnStyle(i, points.length)}
            {...tip(<Readout title={bucketLabel(bucket, period)} value={share === undefined ? 'No usage' : `${percent(share)} of input from cache${usual === undefined ? '' : `, your usual ${percent(usual)}`}`} />)}
          />
        ))}
        {points.map(({ bucket, share, value }, i) => value !== undefined && (
          <span className="hit-flag" key={bucket} style={{ left: `${x(i)}%`, top: `${y(share!)}%` }}>
            <span className="hit-dot" />
            {shown.has(bucket) && <span className={`hit-value ${shown.get(bucket)}`}>{percent(share!)}</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/** What each bucket's cache writes cost, what was new to the cache under what was written again. */
function WritesPlot({ period, starts, writes }: { period: Period; starts: readonly string[]; writes: Insights['writes'] }) {
  const tip = useTip();
  const byBucket = new Map(writes.map(row => [row.bucket, row]));
  const step = halfStep(Math.max(0, ...writes.map(row => row.fresh + row.again)));
  const top = 2 * step;
  const tickText = (value: number) => (value === 0 ? '0' : Number.isInteger(value) ? formatUsdShort(value) : formatUsd(value));

  return (
    <div aria-label={`Cost of the cache writes per ${period}`} className={starts.length > MAX_GAPPED_COLUMNS ? 'insight-plot writes-plot dense' : 'insight-plot writes-plot'} role="group">
      <div className="insight-area">
        {[0, step, top].map(value => <GridLine base={value === 0} key={value} label={tickText(value)} share={value / top} />)}
        {starts.map((bucket, i) => {
          const { again = 0, fresh = 0 } = byBucket.get(bucket) ?? {};
          const value = byBucket.has(bucket) ? `${formatUsdAmount(fresh)} new to the cache\n${formatUsdAmount(again)} written again` : 'No cache writes';
          return (
            <span className="insight-column writes-column" key={bucket} style={columnStyle(i, starts.length)} {...tip(<Readout title={bucketLabel(bucket, period)} value={value} />)}>
              <span className="writes-again" style={{ height: `${again / top * 100}%` }} />
              <span className="writes-fresh" style={{ height: `${fresh / top * 100}%` }} />
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** A card's title with its figure at the right. */
function Head({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="card-head">
      <h2>{title}</h2>
      <span className="card-head-spacer" />
      <p className="insight-stat">{children}</p>
    </div>
  );
}

/** The two colors of the cache writes, named. */
function WritesKeys() {
  return (
    <>
      <li>
        <span aria-hidden="true" className="insight-key fresh" />
        new to the cache
      </li>
      <li>
        <span aria-hidden="true" className="insight-key again" />
        written again
      </li>
    </>
  );
}

function HitHead({ rows }: { rows: readonly UsageQueryRow[] }) {
  const hit = totalCacheHit(rows);
  return (
    <Head title="Cache hit">
      <strong>{hit === undefined ? '—' : formatPercent(hit * 100)}</strong>
    </Head>
  );
}

function CausesHead({ cost, rows }: { cost: number; rows: readonly CauseRow[] }) {
  const { total } = writeTotals(rows);
  return (
    <Head title="Why the cache was written">
      <strong>{formatUsdAmount(total)}</strong>
      {cost > 0 && <span>{`${formatPercent(total / cost * 100)} of the cost`}</span>}
    </Head>
  );
}

function hitChart(insights: Insights, view: LoadedView) {
  const { period, rows, starts } = periodOf(view);
  const usual = insights.usualHit;
  const shares = hitPoints(starts, rows, undefined, 0).flatMap(point => (point.share === undefined ? [] : [point.share]));
  const scale = hitScale(usual === undefined ? shares : [...shares, usual]);
  return { period, points: hitPoints(starts, rows, usual, scale.low), rows, scale, starts, usual };
}

/** The desktop's card: the cache hit over the cache writes of the same days, and beside them why they were written. */
export function CacheCard({ insights, view }: Props) {
  const { period, points, rows, scale, starts, usual } = hitChart(insights, view);
  const causes = causeRows(insights.causes);
  const { again, fresh } = writeTotals(causes);
  return (
    <section className="card insight-card cache-card">
      <div className="cache-columns">
        <div className="cache-column">
          <HitHead rows={rows} />
          <HitPlot period={period} points={points} scale={scale} usual={usual} />
          <div className="writes-head">
            <h3>{`Cache writes per ${period}`}</h3>
            <ul className="legend insight-legend">
              <WritesKeys />
            </ul>
          </div>
          <WritesPlot period={period} starts={starts} writes={insights.writes} />
          <Axis period={period} phone={false} starts={starts} />
        </div>
        <div className="cache-column">
          <CausesHead cost={insights.cost} rows={causes} />
          <BarList detail={row => plural(row.calls, 'call')} rows={causes} />
          <div className="insight-figures">
            <Tile className="key-fresh" label="New to the cache" value={formatUsdAmount(fresh)} />
            <Tile className="key-again" label="Written again" value={formatUsdAmount(again)} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** The phone's card of the cache hit: its columns of cache writes would be too thin to compare. */
export function CacheHitCard({ insights, view }: Props) {
  const { period, points, rows, scale, starts, usual } = hitChart(insights, view);
  return (
    <section className="card insight-card cache-hit-card">
      <HitHead rows={rows} />
      <HitPlot period={period} points={points} scale={scale} usual={usual} />
      <Axis period={period} phone starts={starts} />
      <ul className="legend insight-legend">
        <li>
          <span aria-hidden="true" className="insight-key line" />
          share of input read from cache
        </li>
        <li>
          <span aria-hidden="true" className="insight-key usual" />
          your usual
        </li>
      </ul>
    </section>
  );
}

/** The phone's card of the causes: each row's number of calls is in its tooltip. */
export function CacheCausesCard({ insights }: Pick<Props, 'insights'>) {
  const causes = causeRows(insights.causes);
  return (
    <section className="card insight-card cache-causes-card">
      <CausesHead cost={insights.cost} rows={causes} />
      <BarList readout={row => <Readout title={row.label} value={plural(row.calls, 'call')} />} rows={causes} />
      <ul className="legend insight-legend">
        <WritesKeys />
      </ul>
    </section>
  );
}
