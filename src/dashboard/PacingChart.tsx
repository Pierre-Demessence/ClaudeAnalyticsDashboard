import { useLayoutEffect, useRef, useState } from 'react';

import type { WindowForecast } from '@/core/forecast';
import type { WeekPacing } from '@/core/pacing';

import { DAY_MS } from '@/core/calibration';
import { PLAN_LABELS } from '@/core/plans';
import { floorPercentPerDay, formatDateTime, formatPercent, formatPercentPerDay, formatWeekday, formatWeekdayTime } from '@/dashboard/format';
import { scaleMax } from '@/dashboard/scale';

// Plot area inside the view box, as wide as the chart is drawn so the text keeps its size; labels use the margins.
const LEFT = 44;
const TOP = 20;
const BOTTOM = 240;
const HEIGHT = 280;
const RIGHT_MARGIN = 70;
/** The view box's width before the chart has been measured (and where nothing can be: tests). */
const FALLBACK_WIDTH = 1000;
const MIN_WIDTH = 280;

/** The width in px of the element behind `ref`, kept up to date; undefined until measured. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined')
      return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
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
  const days = Array.from({ length: Math.round((to - from) / DAY_MS) }, (_, i) => from + i * DAY_MS);
  const nowX = x(now);
  const nowY = y(usedNow);
  // Early in the week there is no room left of now for the "actual" label.
  const labelBefore = nowX - LEFT > 120;
  // Usage only grows, so the actual line stays under the dot and the label above it is clear, except
  // for the limit line when usage nears 100%: then the label goes just above that line. Its text spans
  // about 14 units above its baseline.
  const limitAboveDot = nowY - y(100);
  const labelY = limitAboveDot > 2 && limitAboveDot < 26 ? y(100) - 6 : nowY - 8;
  const actual = points.map(p => `${x(p.at)},${y(p.percent)}`).join(' ');
  // "even pace" sits under its line three quarters of the way, clear of the limit line above.
  const evenFrom = restart?.at ?? from;
  const evenAt = 0.75;
  const evenLabelAt = evenFrom + evenAt * (to - evenFrom);
  // The restart label sits right of its line under the limit line, or left of it near the right edge.
  const restartX = restart && x(restart.at);
  const restartLeft = restartX !== undefined && restartX > right - 170;
  const restartLabel = restart && (restart.plan === restart.previousPlan
    ? `usage reset ${formatWeekdayTime(restart.at)}`
    : `${PLAN_LABELS[restart.plan]} from ${formatWeekdayTime(restart.at)}`);
  const usedSince = restart ? `since the ${restart.plan === restart.previousPlan ? 'reset' : 'plan change'}` : 'so far';
  const earlierLegend = restart?.plan === restart?.previousPlan ? 'before the reset' : 'before the plan change';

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
          {days.map(day => (
            <text className="pacing-axis" key={day} textAnchor="middle" x={x(day + DAY_MS / 2)} y={BOTTOM + 22}>{formatWeekday(day)}</text>
          ))}
          <line className="pacing-limit" x1={LEFT} x2={right} y1={y(100)} y2={y(100)} />
          <text className="pacing-label-strong" textAnchor="end" x={right} y={y(100) - 6}>limit</text>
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
              <text className="pacing-label" textAnchor={restartLeft ? 'end' : 'start'} x={restartLeft ? restartX - 6 : restartX + 6} y={y(100) + 16}>{restartLabel}</text>
            </>
          )}
          <line className="pacing-even" x1={x(evenFrom)} x2={x(to)} y1={y(0)} y2={y(100)} />
          <text className="pacing-label" x={x(evenLabelAt)} y={y(100 * evenAt) + 18}>even pace</text>
          <polyline className="pacing-actual" points={actual} />
          {forecast && <line className="pacing-projection" x1={nowX} x2={x(to)} y1={nowY} y2={y(forecast.median)} />}
          <line className="pacing-now" x1={nowX} x2={nowX} y1={TOP + 4} y2={BOTTOM} />
          <text className="pacing-label-strong" x={nowX + 4} y={BOTTOM - 4}>now</text>
          <circle className="pacing-dot" cx={nowX} cy={nowY} r="5" />
          <text className="pacing-value" textAnchor={labelBefore ? 'end' : 'start'} x={labelBefore ? nowX - 8 : nowX + 8} y={labelY}>{`actual ${formatPercent(usedNow)}`}</text>
          {forecast && <text className="pacing-value" x={right + 6} y={y(forecast.median) + 4}>{formatPercent(forecast.median)}</text>}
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
