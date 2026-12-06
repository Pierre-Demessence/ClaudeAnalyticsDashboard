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

/** The cost split between the main agent and its subagents, the main agent's by effort level, then the subagents by type and everything by surface. */
export function SpendCard({ breakdown, range }: { breakdown: Breakdown; range?: string }) {
  const tip = useTip();
  const { agents, effort, subagentTypes, surfaces, total } = breakdown;
  const effortTotal = effort.reduce((sum, e) => sum + e.cost, 0);
  // A level that rounds to 0% has no part to draw: its name would not fit and the bar would not show it.
  const shown = effort.filter(e => percentOf(e.cost, effortTotal) >= 0.5);
  const shownTotal = shown.reduce((sum, e) => sum + e.cost, 0);
  const levels = shown.map(e => ({ name: EFFORTS[e.level] ?? e.level, cost: e.cost, shade: effortShade(e.level), text: `${EFFORTS[e.level] ?? e.level} ${formatPercent(percentOf(e.cost, effortTotal))}` }));
  const main = `Main agent ${formatPercent(percentOf(agents.main, total.cost))} · ${formatDollars(agents.main)}`;
  const subagents = `Subagents ${formatPercent(percentOf(agents.subagents, total.cost))} · ${formatDollars(agents.subagents)}`;

  return (
    <section className="card spend-card">
      <div className="card-head">
        <h2>Who spends it</h2>
        <span className="card-subtitle">{range ? formatDollars(total.cost) : `${formatDollars(total.cost)} this week`}</span>
      </div>
      <div aria-label={`${main}, ${subagents}`} className="spend-split" role="img">
        <span className="spend-main" style={{ flexGrow: percentOf(agents.main, total.cost) }} {...tip(main, { focusable: false, whenClipped: true })}>{main}</span>
        <span className="spend-sub" style={{ flexGrow: percentOf(agents.subagents, total.cost) }} {...tip(subagents, { focusable: false, whenClipped: true })}>{subagents}</span>
      </div>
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
      {surfaces.length > 1 && (
        <>
          <h3 className="spend-label">By surface</h3>
          <ShareBars
            rows={surfaces.map(s => ({ cost: s.cost, label: s.entrypoint ? SURFACES[s.entrypoint] ?? s.entrypoint : 'Unknown', title: s.entrypoint }))}
            total={total.cost}
          />
        </>
      )}
    </section>
  );
}
