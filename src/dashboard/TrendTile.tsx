import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';

import { formatPercent } from '@/dashboard/format';
import { Readout } from '@/dashboard/Readout';
import { Tile } from '@/dashboard/Tile';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/trendTile.css';

/** The sparkline's box: 100 wide, stretched to the tile, and this high. */
const HEIGHT = 26;

interface Trend {
  labels: readonly string[];
  values: readonly number[];
  format: (value: number) => string;
}

/** A figure's course over its buckets, from zero; each bucket is named with its figure under the pointer or a tap. */
function Sparkline({ format, labels, values }: Trend) {
  const tip = useTip();
  const max = Math.max(0, ...values);
  const y = (value: number) => (HEIGHT - 1 - (max > 0 ? value / max * (HEIGHT - 4) : 0)).toFixed(1);
  // One bucket has no line to draw: it is a dot.
  const single = values.length === 1;
  // Where a bucket's point sits across the line; it answers for half a step on each side of it.
  const across = (i: number) => (single ? 50 : i * 100 / (values.length - 1));
  const half = single ? 50 : 50 / (values.length - 1);
  const path = single
    ? `M50 ${y(values[0]!)}h0`
    : values.map((value, i) => `${i ? 'L' : 'M'}${across(i).toFixed(1)} ${y(value)}`).join(' ');
  return (
    <span aria-hidden="true" className="sparkline-box">
      <svg className={single ? 'sparkline sparkline-dot' : 'sparkline'} height={HEIGHT} preserveAspectRatio="none" viewBox={`0 0 100 ${HEIGHT}`} width="100%">
        <path d={path} vectorEffect="non-scaling-stroke" />
      </svg>
      {values.map((value, i) => {
        const left = Math.max(0, across(i) - half);
        const width = Math.min(100, across(i) + half) - left;
        const place = { '--x': `${(across(i) - left) / width * 100}%`, '--y': `${y(value)}px`, 'left': `${left}%`, 'width': `${width}%` } as CSSProperties;
        // eslint-disable-next-line react/no-array-index-key -- a bucket is its place on the line
        return <span className="sparkline-at" key={i} style={place} {...tip(<Readout title={labels[i]!} value={format(value)} />, { focusable: false })} />;
      })}
    </span>
  );
}

/** The arrow of a change: up or down by the sign of `by`, flat at zero. */
export function Direction({ by }: { by: number }) {
  let Arrow = ArrowRight;
  let direction = '';
  if (by > 0) {
    Arrow = ArrowUpRight;
    direction = 'Up ';
  }
  else if (by < 0) {
    Arrow = ArrowDownRight;
    direction = 'Down ';
  }
  return (
    <>
      <Arrow aria-hidden="true" size={13} />
      {direction && <span className="visually-hidden">{direction}</span>}
    </>
  );
}

/** An arrow and the size of the change, in percent; a flat one, neither up nor down, when it rounds to none. */
export function Change({ percent }: { percent: number }) {
  const rounded = Math.round(percent);
  return (
    <>
      <Direction by={rounded} />
      {formatPercent(Math.abs(rounded))}
    </>
  );
}

/**
 * A tile with its change against the previous period and its sparkline; its change line keeps its height without
 * one, and holds `foot` for a figure that has no change.
 */
export function TrendTile({ change, className, foot, format = String, label, spark, sparkLabels = [], tip, value }: { change?: number; className?: string; foot?: ReactNode; format?: (value: number) => string; label: string; spark?: readonly number[]; sparkLabels?: readonly string[]; tip?: HTMLAttributes<HTMLDivElement>; value: ReactNode }) {
  return (
    <Tile
      className={className ? `trend-tile ${className}` : 'trend-tile'}
      foot={(
        <>
          <span className="trend-change">{foot ?? (change !== undefined && <Change percent={change} />)}</span>
          {spark && spark.length > 0 && <Sparkline format={format} labels={sparkLabels} values={spark} />}
        </>
      )}
      label={label}
      tip={tip}
      value={value}
    />
  );
}
