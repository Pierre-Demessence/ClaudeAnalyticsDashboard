import type { Breakdown } from '@/core/breakdown';

import { ShareBars } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { effortShade } from '@/dashboard/tokensData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/tokens.css';

const EFFORTS: Record<string, string> = { high: 'High', low: 'Low', max: 'Max', medium: 'Medium', xhigh: 'Extra high' };

const SURFACES: Record<string, string> = {
  'claude-desktop': 'Desktop',
  'claude-vscode': 'VS Code',
  'cli': 'Terminal',
  'sdk-py': 'Python SDK',
  'sdk-ts': 'TypeScript SDK',
};

interface SplitPart { name: string; cost: number; text: string }

/** The parts of a split bar, "Main agent 54% · $706"; like the effort levels, a part that rounds to 0% is left out. */
function splitParts(items: readonly { cost: number; name: string }[], total: number): SplitPart[] {
  return items
    .filter(item => percentOf(item.cost, total) >= 0.5)
    .map(item => ({ ...item, text: `${item.name} ${formatPercent(percentOf(item.cost, total))} · ${formatDollars(item.cost)}` }));
}

/** One bar split into parts: solid, then soft, alternating. */
function SplitBar({ parts, total }: { parts: readonly SplitPart[]; total: number }) {
  const tip = useTip();
  if (parts.length === 0)
    return null;
  return (
    <div aria-label={parts.map(part => part.text).join(', ')} className="spend-split" role="img">
      {parts.map((part, i) => (
        <span
          className={i % 2 === 0 ? 'spend-main' : 'spend-sub'}
          key={part.name}
          style={{ flexGrow: percentOf(part.cost, total) }}
          {...tip(part.text, { focusable: false, whenClipped: true })}
        >
          {part.text}
        </span>
      ))}
    </div>
  );
}

/** The cost split between the main agent and its subagents, the main agent's by effort level, the subagents by type, then everything split by surface. */
export function SpendCard({ breakdown }: { breakdown: Breakdown }) {
  const tip = useTip();
  const { agents, effort, subagentTypes, surfaces, total } = breakdown;
  const effortTotal = effort.reduce((sum, e) => sum + e.cost, 0);
  // A level that rounds to 0% has no part to draw: its name would not fit and the bar would not show it.
  const shown = effort.filter(e => percentOf(e.cost, effortTotal) >= 0.5);
  const shownTotal = shown.reduce((sum, e) => sum + e.cost, 0);
  const levels = shown.map(e => ({ name: EFFORTS[e.level] ?? e.level, cost: e.cost, shade: effortShade(e.level), text: `${EFFORTS[e.level] ?? e.level} ${formatPercent(percentOf(e.cost, effortTotal))}` }));
  const agentParts = splitParts([{ name: 'Main agent', cost: agents.main }, { name: 'Subagents', cost: agents.subagents }], total.cost);
  const surfaceParts = splitParts(surfaces.map(s => ({ name: s.entrypoint ? SURFACES[s.entrypoint] ?? s.entrypoint : 'Unknown', cost: s.cost })), total.cost);

  return (
    <section className="card spend-card">
      <div className="card-head">
        <h2>Who spends it</h2>
        <span className="card-subtitle">{formatDollars(total.cost)}</span>
      </div>
      <SplitBar parts={agentParts} total={total.cost} />
      {levels.length > 0 && (
        <>
          <div className="spend-heading">
            <h3 className="spend-label">Main agent, by effort level</h3>
            <InfoTip label="About effort levels">Subagents record no effort, so their cost is not here.</InfoTip>
          </div>
          <div aria-label={levels.map(l => l.text).join(', ')} className="spend-split spend-levels" role="img">
            {levels.map(level => (
              <span
                className={`spend-part spend-level-${level.shade}`}
                key={level.name}
                style={{ flexGrow: percentOf(level.cost, shownTotal) }}
                {...tip(`${level.text} · ${formatDollars(level.cost)}`, { focusable: false, whenClipped: true })}
              >
                {level.text}
              </span>
            ))}
          </div>
        </>
      )}
      {subagentTypes.length > 0 && (
        <>
          <h3 className="spend-label">Subagents, by type</h3>
          <ShareBars rows={subagentTypes.map(s => ({ cost: s.cost, label: s.type ?? 'Unknown' }))} total={agents.subagents} />
        </>
      )}
      {surfaceParts.length > 0 && (
        <>
          <h3 className="spend-label">By surface</h3>
          <SplitBar parts={surfaceParts} total={total.cost} />
        </>
      )}
    </section>
  );
}
