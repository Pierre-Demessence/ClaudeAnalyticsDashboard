import type { ReactNode } from 'react';

import type { Period } from '@/dashboard/usageData';

import { formatDay } from '@/dashboard/format';
import { axisStarts, lineSegments } from '@/dashboard/insightsData';
// The charts' gridlines are those of a conversation's chart.
import '@/dashboard/conversationPage.css';
import '@/dashboard/insights.css';

/** Up to this many, each column has the width to center its date under it. */
const MAX_CENTERED_DATES = 8;

/** A gridline at `share` of the plot's height, with its figure. */
export function GridLine({ base, label, share }: { base: boolean; label: string; share: number }) {
  return (
    <span aria-hidden="true" className={base ? 'chart-line base' : 'chart-line'} style={{ bottom: `${share * 100}%` }}>
      <span>{label}</span>
    </span>
  );
}

/** The dates under a chart, each at the start of its column. */
export function Axis({ period, phone, starts }: { period: Period; phone: boolean; starts: readonly string[] }) {
  const dated = axisStarts(starts, period, phone);
  return (
    <div aria-hidden="true" className={starts.length > MAX_CENTERED_DATES ? 'insight-axis' : 'insight-axis few'}>
      {starts.map(start => <span key={start}>{dated.has(start) ? formatDay(start) : ''}</span>)}
    </div>
  );
}

/**
 * A line over one value per bucket, broken where a bucket has none. `y` places a value in percent from the top;
 * `marked` names the buckets that draw a dot of their own; `children` are what the line is drawn over.
 */
export function LineMarks({ children, marked, values, y }: { children?: ReactNode; marked?: (i: number) => boolean; values: readonly (number | undefined)[]; y: (value: number) => number }) {
  const x = (i: number) => (i + 0.5) / values.length * 100;
  const segments = lineSegments(values);
  return (
    <>
      <svg aria-hidden="true" className="hit-line" preserveAspectRatio="none" viewBox="0 0 100 100">
        {children}
        {segments.filter(segment => segment.length > 1).map(segment => <polyline key={segment[0]!.i} points={segment.map(({ i, value }) => `${x(i)},${y(value)}`).join(' ')} />)}
      </svg>
      {/* A bucket alone between two gaps has no line: its dot shows it. */}
      {segments.filter(segment => segment.length === 1).map(([point]) => !marked?.(point!.i) && <span className="hit-dot" key={point!.i} style={{ left: `${x(point!.i)}%`, top: `${y(point!.value)}%` }} />)}
    </>
  );
}
