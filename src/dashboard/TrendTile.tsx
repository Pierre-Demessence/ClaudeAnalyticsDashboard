import type { ReactNode } from 'react';

import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';

import { formatPercent } from '@/dashboard/format';
import { Tile } from '@/dashboard/Tile';
import '@/dashboard/trendTile.css';

/** The sparkline's box: 100 wide, stretched to the tile, and this high. */
const HEIGHT = 26;

/** A figure's course over its buckets, from zero: the shape only, so it has no readout. */
function Sparkline({ values }: { values: readonly number[] }) {
  const max = Math.max(0, ...values);
  const y = (value: number) => (HEIGHT - 1 - (max > 0 ? value / max * (HEIGHT - 4) : 0)).toFixed(1);
  // One bucket has no line to draw: it is a dot.
  const single = values.length === 1;
  const path = single
    ? `M50 ${y(values[0]!)}h0`
    : values.map((value, i) => `${i ? 'L' : 'M'}${(i * 100 / (values.length - 1)).toFixed(1)} ${y(value)}`).join(' ');
  return (
    <svg aria-hidden="true" className={single ? 'sparkline sparkline-dot' : 'sparkline'} height={HEIGHT} preserveAspectRatio="none" viewBox={`0 0 100 ${HEIGHT}`} width="100%">
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** An arrow and the size of the change, in percent; a flat one, neither up nor down, when it rounds to none. */
function Change({ percent }: { percent: number }) {
  const rounded = Math.round(percent);
  let Arrow = ArrowRight;
  let direction = '';
  if (rounded > 0) {
    Arrow = ArrowUpRight;
    direction = 'Up ';
  }
  else if (rounded < 0) {
    Arrow = ArrowDownRight;
    direction = 'Down ';
  }
  return (
    <>
      <Arrow aria-hidden="true" size={13} />
      {direction && <span className="visually-hidden">{direction}</span>}
      {formatPercent(Math.abs(rounded))}
    </>
  );
}

/**
 * A tile with its change against the previous period and its sparkline; its change line keeps its height without
 * one, and holds `foot` for a figure that has no change.
 */
export function TrendTile({ change, className, foot, label, spark, value }: { change?: number; className?: string; foot?: string; label: string; spark?: readonly number[]; value: ReactNode }) {
  return (
    <Tile
      className={className ? `trend-tile ${className}` : 'trend-tile'}
      foot={(
        <>
          <span className="trend-change">{foot ?? (change !== undefined && <Change percent={change} />)}</span>
          {spark && spark.length > 0 && <Sparkline values={spark} />}
        </>
      )}
      label={label}
      value={value}
    />
  );
}
