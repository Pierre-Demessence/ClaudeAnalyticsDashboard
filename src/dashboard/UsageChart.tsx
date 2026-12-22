import type { TooltipContentProps } from 'recharts';

import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import type { Family } from '@/core/family';
import type { LoadedView } from '@/dashboard/history';
import type { Bucket, Period } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { familyOf } from '@/core/family';
import { formatDay, formatTokens, formatUsdAmount } from '@/dashboard/format';
import { Legend, Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { bucketStarts, formatAmount, labelledStarts, metricOf, toBuckets, usageCsv } from '@/dashboard/usageData';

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

/** Most bars a fixed gap between them suits: past it, a phone's bars turn to hairlines and then to nothing. */
const MAX_FIXED_GAP_BARS = 45;

/** How far an upgrade's tick reaches under the x-axis: short of the day labels. */
const UPGRADE_TICK = 6;

/** An upgrade's mark: a short tick under the x-axis at its bar, drawn from the reference line's ends that Recharts passes. */
export function UpgradeTick({ x1, y1, y2 }: { x1?: number; x2?: number; y1?: number; y2?: number }) {
  if (x1 === undefined || y1 === undefined || y2 === undefined)
    return <g />;
  const axis = Math.max(y1, y2);
  return <line className="upgrade-tick" x1={x1} x2={x1} y1={axis} y2={axis + UPGRADE_TICK} />;
}

/** Hands `text` to the browser as a file to save. */
function saveFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  // Not at once: some browsers read the address after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Tokens or API dollars per day, or per weekly window over a long range, by model family, with the Claude Code upgrades
 * marked by a tick under their bar (the version is in the bar's tooltip) and the figures as a CSV download.
 */
export function UsageChart({ view }: { view: LoadedView }) {
  const { activity, range, usage } = view.history;
  // A range too long for a bar per day has only the weekly windows.
  const period: Period = usage.chartByDay ? 'day' : 'week';
  const rows = usage.chartByDay ?? usage.chartByWeek ?? [];
  const starts = bucketStarts(range, view.ctx, period, rows);
  const metric = metricOf(view.filters?.unit);
  const data = toBuckets(rows, metric, period, activity.upgrades, view.ctx.timeZone, starts);
  const families = new Set<Family>(rows.map(row => familyOf(row.key ?? '')));
  const series = SERIES.filter(s => families.has(s.family));
  const hasUpgrade = data.some(bucket => bucket.upgrade);
  const title = `${metric === 'cost' ? 'API $' : 'Tokens'} per ${period}`;
  const { timeZone } = view.ctx;
  const download = () => saveFile(`claude-usage-${dayKey(range.from, timeZone)}-${dayKey(range.to - 1, timeZone)}.csv`, usageCsv(rows, period, timeZone));

  return (
    <section className="card usage-chart-card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="card-head-spacer" />
        <button aria-label="Download CSV" className="icon-button" onClick={download} type="button">
          <Download aria-hidden="true" size={15} />
        </button>
      </div>
      {rows.length === 0
        ? <p className="empty">No usage in this range.</p>
        : (
            <>
              <div aria-label={`${title} by model family`} className="chart" role="img">
                <ResponsiveContainer height={226} width="100%">
                  <BarChart barCategoryGap={data.length > MAX_FIXED_GAP_BARS ? '10%' : 1.5} data={data} margin={{ bottom: 0, left: 0, right: 0, top: 8 }}>
                    <CartesianGrid stroke="var(--grid)" vertical={false} />
                    {/* Tall enough to set the dates clear of the upgrade ticks. */}
                    <XAxis axisLine={false} dataKey="bucket" height={48} interval="preserveStartEnd" minTickGap={24} tick={{ fill: 'var(--text-secondary)', fontSize: 11.5 }} tickFormatter={formatDay} tickLine={false} tickMargin={18} ticks={labelledStarts(starts, period)} />
                    {/* The amounts line up with the title: they start at the card's left edge. */}
                    <YAxis axisLine={false} tick={{ dx: -40, fill: 'var(--text-secondary)', fontSize: 11.5, textAnchor: 'start' }} tickCount={3} tickFormatter={metric === 'cost' ? formatUsdAmount : formatTokens} tickLine={false} width={48} />
                    <Tooltip
                      content={props => <UsageTooltip active={props.active} format={formatAmount(metric)} payload={props.payload} />}
                      cursor={{ fill: 'var(--hover)' }}
                    />
                    {/* SERIES order: Opus at the bottom of each bar. */}
                    {series.map(s => (
                      <Bar
                        dataKey={(bucket: Bucket) => bucket.values[s.family] ?? 0}
                        fill={s.color}
                        isAnimationActive={false}
                        key={s.family}
                        maxBarSize={80}
                        name={s.family}
                        stackId="usage"
                      />
                    ))}
                    {data.filter(bucket => bucket.upgrade).map(bucket => (
                      <ReferenceLine key={bucket.bucket} shape={UpgradeTick} x={bucket.bucket} />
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
