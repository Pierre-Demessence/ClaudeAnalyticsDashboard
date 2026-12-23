import type { UsageQueryRow } from '@/core/usageQuery';
import type { BarRow } from '@/dashboard/insightsData';
import type { Metric } from '@/dashboard/usageData';

import { BarList } from '@/dashboard/BarList';
import { percentOf } from '@/dashboard/costSplit';
import { formatPercent } from '@/dashboard/format';
import { spendOf } from '@/dashboard/insightsData';
import { formatAmount } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';

interface SplitPart { name: string; amount: number; text: string }

/** One bar split between the main agent and the subagents, each part naming itself; a part that rounds to 0% is left out. */
function SplitBar({ parts }: { parts: readonly SplitPart[] }) {
  const tip = useTip();
  if (parts.length === 0)
    return null;
  return (
    <div aria-label={parts.map(part => part.text).join(', ')} className="spend-split" role="img">
      {parts.map(part => (
        <span
          className={part.name === 'Subagents' ? 'spend-sub' : 'spend-main'}
          key={part.name}
          style={{ flexGrow: part.amount }}
          {...tip(part.text, { focusable: false, whenClipped: true })}
        >
          {part.text}
        </span>
      ))}
    </div>
  );
}

/** A heading over its rows of name, bar and amount; neither without a row. */
function Group({ format, rows, title }: { format: (value: number) => string; rows: readonly BarRow[]; title: string }) {
  if (rows.length === 0)
    return null;
  return (
    <>
      <h3>{title}</h3>
      <BarList className="spend-bars" format={format} rows={rows} />
    </>
  );
}

/** The usage split between the main agent and its subagents, the main agent's by effort level, the subagents' by type. */
export function SpendCard({ metric, phone, rows }: { metric: Metric; phone: boolean; rows: readonly UsageQueryRow[] }) {
  const { effort, main, subagents, types } = spendOf(rows, metric);
  const format = formatAmount(metric);
  const total = main + subagents;
  // A phone's bar has no room for "Main agent" beside its figures.
  const parts = [{ name: phone ? 'Main' : 'Main agent', amount: main }, { name: 'Subagents', amount: subagents }]
    .filter(part => percentOf(part.amount, total) >= 0.5)
    // The parts grow by their share, so that a period of next to nothing still fills the bar.
    .map(({ name, amount }) => ({ name, amount: percentOf(amount, total), text: `${name} ${formatPercent(percentOf(amount, total))} · ${format(amount)}` }));

  return (
    <section className="card insight-card spend-card">
      <div className="card-head">
        <h2>Who spends it</h2>
      </div>
      <SplitBar parts={parts} />
      <Group format={format} rows={effort} title="Main agent, by effort level" />
      <Group format={format} rows={types} title="Subagents, by type" />
    </section>
  );
}
