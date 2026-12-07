import type { TooltipContentProps } from 'recharts';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import type { Family } from '@/core/family';
import type { HistoryView } from '@/dashboard/history';
import type { Bucket, Metric, Period } from '@/dashboard/usageData';

import { familyOf } from '@/core/family';
import { formatTokens, formatUsd, formatUsdShort } from '@/dashboard/format';
import { Legend, Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { Toggle } from '@/dashboard/Toggle';
import { toBuckets } from '@/dashboard/usageData';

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

/** How far an upgrade's tick reaches under the x-axis: short of the day labels. */
const UPGRADE_TICK = 6;

/** An upgrade's mark: a short tick under the x-axis at its day, drawn from the reference line's ends that Recharts passes. */
export function UpgradeTick({ x1, y1, y2 }: { x1?: number; x2?: number; y1?: number; y2?: number }) {
  if (x1 === undefined || y1 === undefined || y2 === undefined)
    return <g />;
  const axis = Math.max(y1, y2);
  return <line className="upgrade-tick" x1={x1} x2={x1} y1={axis} y2={axis + UPGRADE_TICK} />;
}

/** Daily or weekly usage per model family, with the Claude Code upgrades marked by a tick under their day (the version is in the day's tooltip). */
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
  const hasUpgrade = data.some(bucket => bucket.upgrade);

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
                <ResponsiveContainer height={280} width="100%">
                  <BarChart data={data} margin={{ bottom: 0, left: 0, right: 16, top: 8 }}>
                    <CartesianGrid stroke="var(--grid)" vertical={false} />
                    <XAxis dataKey="label" minTickGap={12} stroke="var(--text-secondary)" tick={{ fontSize: 12 }} tickLine={false} />
                    <YAxis stroke="var(--text-secondary)" tick={{ fontSize: 12 }} tickFormatter={(v: number) => (metric === 'cost' ? formatUsdShort(v) : formatTokens(v))} tickLine={false} width={64} />
                    <Tooltip
                      content={props => <UsageTooltip active={props.active} format={format} payload={props.payload} />}
                      cursor={{ fill: 'var(--hover)' }}
                    />
                    {/* SERIES order: Opus at the bottom of each bar. */}
                    {series.map((s, index) => (
                      <Bar
                        dataKey={(bucket: Bucket) => bucket.values[s.family] ?? 0}
                        fill={s.color}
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
                      <ReferenceLine key={bucket.bucket} shape={UpgradeTick} x={bucket.label} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <Legend series={series}>
                {hasUpgrade && (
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
