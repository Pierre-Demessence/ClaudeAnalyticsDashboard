import type { TooltipContentProps } from 'recharts';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import type { Family } from '@/core/family';
import type { HistoryView } from '@/dashboard/history';
import type { Bucket, Metric, Period } from '@/dashboard/usageData';

import { familyOf } from '@/core/family';
import { formatTokens, formatUsd, formatUsdShort } from '@/dashboard/format';
import { SERIES } from '@/dashboard/models';
import { Legend, Swatch } from '@/dashboard/Patterns';
import { Toggle } from '@/dashboard/Toggle';
import { labelRows, labelWidth, toBuckets } from '@/dashboard/usageData';

/** The plot's left edge (the Y axis' width) and the right margin, in px: where a bar's line stands is computed from them. */
const AXIS_WIDTH = 64;
const RIGHT_MARGIN = 16;
/** The chart's width before it has been measured (and where nothing can be: tests). */
const FALLBACK_WIDTH = 700;
/** Height of one row of upgrade labels, in px. */
const LABEL_ROW = 15;

/** Families in the bars' bottom-to-top order, then the total and any upgrade. */
export function UsageTooltip({ active, format, payload }: Pick<TooltipContentProps<number, string>, 'active' | 'payload'> & { format: (value: number) => string }) {
  const bucket = payload?.[0]?.payload as Bucket | undefined;
  if (!active || !bucket)
    return null;
  return (
    <div className="chart-tooltip">
      <strong>{bucket.label}</strong>
      <ul>
        {SERIES.filter(s => bucket.values[s.family] !== undefined).map(s => (
          <li key={s.family}>
            <Swatch series={s} />
            {s.label}
            <span>{format(bucket.values[s.family]!)}</span>
          </li>
        ))}
        <li className="chart-tooltip-total">
          Total
          <span>{format(bucket.total)}</span>
        </li>
      </ul>
      {bucket.upgrade && <p>{`Claude Code ${bucket.upgrade}`}</p>}
    </div>
  );
}

/** Upgrade label above the plot, starting right of its line; a label of the second row has its line drawn up to it. */
function UpgradeLabel({ row, version, viewBox }: { row: number; version: string; viewBox?: { x?: number; y?: number } }) {
  const x = viewBox?.x ?? 0;
  const y = viewBox?.y ?? 0;
  const baseline = y - 4 - row * LABEL_ROW;
  return (
    <g className="upgrade-label">
      {row > 0 && <line x1={x} x2={x} y1={baseline - 10} y2={y} />}
      <text x={x + 4} y={baseline}>{version}</text>
    </g>
  );
}

/** Daily or weekly usage per model family, with the Claude Code upgrades marked on their day. */
export function UsageChart({ view }: { view: HistoryView }) {
  const { activity, usage } = view.history;
  const [chosen, setChosen] = useState<Period>('day');
  const [metric, setMetric] = useState<Metric>('cost');
  // A range too long for a bar per day leaves only the weekly windows.
  const period = usage.day ? chosen : 'week';
  const rows = (period === 'day' ? usage.day : usage.week) ?? [];
  const data = toBuckets(rows, metric, period, activity.upgrades);
  const families = new Set<Family>(rows.map(row => familyOf(row.model)));
  const series = SERIES.filter(s => families.has(s.family));
  const format = metric === 'cost' ? formatUsd : formatTokens;
  const unit = metric === 'cost' ? 'API-equivalent dollars' : 'tokens';
  const [measured, setMeasured] = useState<number>();
  // Each upgrade label sits right of its line: one that would run into the previous moves to the second row.
  const plotWidth = (measured ?? FALLBACK_WIDTH) - AXIS_WIDTH - RIGHT_MARGIN;
  const upgrades = data.flatMap((bucket, index) => (bucket.upgrade ? [{ bucket, x: AXIS_WIDTH + (index + 0.5) * plotWidth / data.length + 4 }] : []));
  const rowOf = new Map(labelRows(upgrades.map(({ bucket, x }) => ({ width: labelWidth(bucket.upgrade!), x }))).flatMap((row, i) => (row === undefined ? [] : [[upgrades[i]!.bucket.bucket, row] as const])));
  const labelRowCount = rowOf.size === 0 ? 0 : Math.max(...rowOf.values()) + 1;

  return (
    <section className="card">
      <div className="card-head">
        <h2>{period === 'day' ? 'Daily usage by model' : 'Weekly usage by model'}</h2>
        <span className="card-subtitle">{period === 'day' ? unit : `per weekly window, ${unit}`}</span>
        <span className="card-head-spacer" />
        <div className="controls">
          <Toggle label="Unit" onChange={setMetric} options={[['cost', 'Dollars'], ['tokens', 'Tokens']]} value={metric} />
          <Toggle label="Bucket" onChange={setChosen} options={usage.day ? [['day', 'Day'], ['week', 'Week']] : [['week', 'Week']]} value={period} />
        </div>
      </div>
      {data.length === 0
        ? <p className="empty">{view.range ? 'No usage in this range.' : 'No usage imported yet.'}</p>
        : (
            <>
              <div className="chart" role="img" aria-label={`Usage ${period === 'day' ? 'per day' : 'per week'} by model family`}>
                <ResponsiveContainer height={280 + labelRowCount * LABEL_ROW} onResize={width => setMeasured(Math.round(width))} width="100%">
                  <BarChart data={data} margin={{ bottom: 0, left: 0, right: RIGHT_MARGIN, top: 8 + labelRowCount * LABEL_ROW }}>
                    <CartesianGrid stroke="var(--grid)" vertical={false} />
                    <XAxis dataKey="label" minTickGap={12} stroke="var(--text-secondary)" tick={{ fontSize: 12 }} tickLine={false} />
                    <YAxis stroke="var(--text-secondary)" tick={{ fontSize: 12 }} tickFormatter={(v: number) => (metric === 'cost' ? formatUsdShort(v) : formatTokens(v))} tickLine={false} width={AXIS_WIDTH} />
                    <Tooltip
                      content={props => <UsageTooltip active={props.active} format={format} payload={props.payload} />}
                      cursor={{ fill: 'var(--hover)' }}
                    />
                    {/* SERIES order: Opus at the bottom of each bar. */}
                    {series.map((s, index) => (
                      <Bar
                        dataKey={(bucket: Bucket) => bucket.values[s.family] ?? 0}
                        fill={`url(#${s.pattern})`}
                        isAnimationActive={false}
                        key={s.family}
                        maxBarSize={40}
                        name={s.family}
                        radius={index === series.length - 1 ? [4, 4, 0, 0] : 0}
                        stackId="usage"
                        stroke="var(--surface-1)"
                        strokeWidth={1}
                      />
                    ))}
                    {data.filter(bucket => bucket.upgrade).map(bucket => (
                      <ReferenceLine
                        key={bucket.bucket}
                        label={rowOf.has(bucket.bucket) ? <UpgradeLabel row={rowOf.get(bucket.bucket)!} version={bucket.upgrade!} /> : undefined}
                        position="start"
                        stroke="var(--text-secondary)"
                        strokeDasharray="4 3"
                        x={bucket.label}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <Legend series={series}>
                {upgrades.length > 0 && (
                  <li>
                    <span aria-hidden="true" className="legend-upgrade" />
                    Claude Code upgrade
                  </li>
                )}
              </Legend>
            </>
          )}
    </section>
  );
}
