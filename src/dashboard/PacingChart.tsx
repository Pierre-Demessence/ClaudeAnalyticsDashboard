import type { WindowForecast } from '@/core/forecast';
import type { WeekPacing } from '@/core/pacing';

import { PLAN_LABELS } from '@/core/plans';
import { floorPercentPerDay, formatDateTime, formatLimitPercent, formatPercent, formatPercentPerDay, formatWeekday, formatWeekdayTime } from '@/dashboard/format';
import { scaleMax } from '@/dashboard/scale';
import { useWidth } from '@/dashboard/useWidth';

// Plot area inside the view box, as wide as the chart is drawn so the text keeps its size; labels use the margins.
const LEFT = 44;
const TOP = 20;
const BOTTOM = 240;
const HEIGHT = 280;
const RIGHT_MARGIN = 70;
/** The view box's width before the chart has been measured (and where nothing can be: tests). */
const FALLBACK_WIDTH = 1000;
const MIN_WIDTH = 280;
/** Width of a 12px label's character, in view-box units: enough to keep a label clear of its neighbors. */
const CHAR_WIDTH = 6.5;
/** Height of a text line, in view-box units. */
const LINE = 14;
/** A calendar day narrower than this, in view-box units, at either end of the window, goes unnamed. */
const MIN_DAY_WIDTH = 26;

/** The calendar days the window touches, cut to the window: each runs from a local midnight (or `from`) to the next (or `to`). */
function daySpans(from: number, to: number): { end: number; start: number }[] {
  const midnight = new Date(from);
  midnight.setHours(24, 0, 0, 0);
  const spans = [];
  let start = from;
  while (midnight.getTime() < to) {
    spans.push({ end: midnight.getTime(), start });
    start = midnight.getTime();
    // By date, not by 24 h, so a daylight-saving change keeps the next tick on midnight.
    midnight.setDate(midnight.getDate() + 1);
  }
  spans.push({ end: to, start });
  return spans;
}

interface Props {
  forecast?: WindowForecast;
  now: number;
  pacing: WeekPacing;
  /** Weekly % now: where the projection starts. */
  usedNow: number;
}

/**
 * Weekly % so far (solid), an even pace to 100 % (dashed), the projection to
 * reset (dotted) with its likely range (band), the limit and now. Each line is
 * labelled on the chart and has its own line style, not only a color. After a
 * restart (an upgrade, a free reset), the earlier part stays as a thinner grey line
 * on its own plan's %, and the actual line, the even pace and the projection start at 0 there.
 */
export function PacingChart({ forecast, now, pacing, usedNow }: Props) {
  const measured = useWidth();
  const width = Math.max(MIN_WIDTH, measured.width || FALLBACK_WIDTH);
  const right = width - RIGHT_MARGIN;
  const { earlier, from, points, restart, roomPerDay, to, usedPerDay } = pacing;
  const top = scaleMax([100, usedNow, forecast?.high ?? 0, ...(earlier ?? []).flatMap(part => part.points.map(p => p.percent))]);
  const x = (at: number) => LEFT + (Math.min(Math.max(at, from), to) - from) / (to - from) * (right - LEFT);
  const y = (percent: number) => BOTTOM - Math.min(percent, top) / top * (BOTTOM - TOP);
  const grid = [0, 25, 50, 75, 100, ...(top > 100 ? [top] : [])];
  const days = daySpans(from, to);
  const nowX = x(now);
  const nowY = y(usedNow);
  // Early in the week there is no room left of now for the "actual" label.
  const labelBefore = nowX - LEFT > 120;
  // Usage only grows, so the actual line stays under the dot and the label above it is clear, except
  // for the limit line when usage nears 100%: then the label goes just above that line, left of the dot
  // (clear of the "limit" text at the line's right end). Right of the dot it would run into that text,
  // so it drops under the dot, where nothing is drawn. Its text spans about 14 units above its baseline.
  const limitAboveDot = nowY - y(100);
  const nearLimit = limitAboveDot > -12 && limitAboveDot < 26;
  const belowDot = nearLimit && !labelBefore;
  const aboveLimitLine = limitAboveDot > 2 && limitAboveDot < 26;
  const labelY = belowDot ? Math.max(nowY, y(100)) + 20 : aboveLimitLine ? y(100) - 6 : nowY - 8;
  const actual = points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ');
  const evenFrom = restart?.at ?? from;
  // The limit, the even pace and the projection all end at the right edge: their labels stack in the right margin,
  // "limit" over the corner the first two share, "even pace" under it, and the forecast % a line clear of both.
  const limitY = y(100) - 4;
  const evenY = y(100) + 12;
  const forecastY = forecast && (forecast.median > 100
    ? Math.min(y(forecast.median) + 4, limitY - LINE)
    : Math.max(y(forecast.median) + 4, evenY + LINE));
  // The restart label flags the top of its line, above the plot where no line reaches, on the side away from now
  // (always later) when the two are too close for it; right of its line when even the axis margin leaves no room left of it.
  const restartX = restart && x(restart.at);
  const restartLabel = restart && (restart.plan === restart.previousPlan
    ? `free reset ${formatWeekdayTime(restart.at)}`
    : `${PLAN_LABELS[restart.plan]} from ${formatWeekdayTime(restart.at)}`);
  const restartWidth = (restartLabel?.length ?? 0) * CHAR_WIDTH;
  const restartLeft = restartX !== undefined
    && nowX - restartX < restartWidth + 12
    && restartX - 4 >= restartWidth;
  const usedSince = restart ? `since the ${restart.plan === restart.previousPlan ? 'free reset' : 'plan change'}` : 'so far';
  const earlierLegend = restart?.plan === restart?.previousPlan ? 'before the free reset' : 'before the plan change';

  return (
    <section className="card">
      <div className="card-head">
        <h2>Budget pacing this week</h2>
        <span className="card-subtitle">{`${formatDateTime(from)} → ${formatDateTime(to)}`}</span>
        <span className="card-head-spacer" />
        {roomPerDay !== undefined && usedNow < 100 && (
          <span className="pacing-room">
            Room left:
            {' '}
            <strong>{formatPercentPerDay(floorPercentPerDay(roomPerDay))}</strong>
            {' '}
            until the reset
            {usedPerDay !== undefined && (
              <>
                {` · ${usedSince} `}
                <strong>{formatPercentPerDay(usedPerDay)}</strong>
              </>
            )}
          </span>
        )}
      </div>
      <div className="pacing-scroll" ref={measured.ref}>
        <svg aria-label="Weekly usage so far against an even pace, with the projection to reset" className="pacing-chart" role="img" viewBox={`0 0 ${width} ${HEIGHT}`}>
          {grid.map(p => (
            <g key={p}>
              <line className="pacing-grid" x1={LEFT} x2={right} y1={y(p)} y2={y(p)} />
              <text className="pacing-axis" textAnchor="end" x={LEFT - 6} y={y(p) + 4}>{formatPercent(p)}</text>
            </g>
          ))}
          {days.slice(1).map(day => (
            <line className="pacing-day-tick" key={day.start} x1={x(day.start)} x2={x(day.start)} y1={BOTTOM} y2={BOTTOM + 6} />
          ))}
          {days.filter((day, i) => (i > 0 && i < days.length - 1) || x(day.end) - x(day.start) >= MIN_DAY_WIDTH).map(day => (
            <text className="pacing-axis" key={day.start} textAnchor="middle" x={(x(day.start) + x(day.end)) / 2} y={BOTTOM + 22}>{formatWeekday(day.start)}</text>
          ))}
          <line className="pacing-limit" x1={LEFT} x2={right} y1={y(100)} y2={y(100)} />
          <text className="pacing-label-strong" x={right + 6} y={limitY}>limit</text>
          {forecast && (
            <polygon className="pacing-band" points={`${nowX},${nowY} ${x(to)},${y(forecast.high)} ${x(to)},${y(forecast.low)}`} />
          )}
          {earlier?.map((part, i) => (
            // eslint-disable-next-line react/no-array-index-key -- parts are a fixed ordered list
            <polyline className="pacing-earlier" key={i} points={part.points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ')} />
          ))}
          {restartX !== undefined && (
            <>
              <line className="pacing-restart" x1={restartX} x2={restartX} y1={TOP + 4} y2={BOTTOM} />
              <text className="pacing-label" textAnchor={restartLeft ? 'end' : 'start'} x={restartLeft ? restartX - 4 : restartX + 4} y={TOP - 8}>{restartLabel}</text>
            </>
          )}
          <line className="pacing-even" x1={x(evenFrom)} x2={x(to)} y1={y(0)} y2={y(100)} />
          <text className="pacing-label" x={right + 6} y={evenY}>even pace</text>
          <polyline className="pacing-actual" points={actual} />
          {forecast && <line className="pacing-projection" x1={nowX} x2={x(to)} y1={nowY} y2={y(forecast.median)} />}
          <line className="pacing-now" x1={nowX} x2={nowX} y1={TOP + 4} y2={BOTTOM} />
          <text className="pacing-label-strong" x={nowX + 4} y={BOTTOM - 4}>now</text>
          <circle className="pacing-dot" cx={nowX} cy={nowY} r="5" />
          <text className="pacing-value" textAnchor={labelBefore ? 'end' : 'start'} x={labelBefore ? nowX - 8 : nowX + 8} y={labelY}>{`actual ${formatLimitPercent(usedNow)}`}</text>
          {forecast && <text className="pacing-value" x={right + 6} y={forecastY}>{formatPercent(forecast.median)}</text>}
        </svg>
      </div>
      <ul className="legend">
        <li>
          <span className="legend-line legend-actual" />
          actual
        </li>
        {earlier && earlier.length > 0 && (
          <li>
            <span className="legend-line legend-earlier" />
            {earlierLegend}
          </li>
        )}
        {forecast && (
          <li>
            <span className="legend-line legend-projection" />
            projection
          </li>
        )}
        <li>
          <span className="legend-line legend-even" />
          even pace to 100%
        </li>
        {forecast && (
          <li>
            <span className="legend-band" />
            likely range
          </li>
        )}
      </ul>
    </section>
  );
}
