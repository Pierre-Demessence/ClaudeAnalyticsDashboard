import type { Breakdown } from '@/core/breakdown';

import { ShareBars } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/tokens.css';

const SURFACES: Record<string, string> = {
  'claude-desktop': 'Desktop',
  'claude-vscode': 'VS Code',
  'cli': 'Terminal',
  'sdk-py': 'Python SDK',
  'sdk-ts': 'TypeScript SDK',
};

/** The cost split between the main agent and its subagents, then the subagents by type and everything by surface. */
export function SpendCard({ breakdown, range }: { breakdown: Breakdown; range?: string }) {
  const tip = useTip();
  const { agents, subagentTypes, surfaces, total } = breakdown;
  const main = `Main agent ${formatPercent(percentOf(agents.main, total.cost))} · ${formatDollars(agents.main)}`;
  const subagents = `Subagents ${formatPercent(percentOf(agents.subagents, total.cost))} · ${formatDollars(agents.subagents)}`;

  return (
    <section className="card spend-card">
      <div className="card-head">
        <h2>Who spends it</h2>
        <span className="card-subtitle">{range ? formatDollars(total.cost) : `${formatDollars(total.cost)} this week`}</span>
      </div>
      <div aria-label={`${main}, ${subagents}`} className="spend-split" role="img">
        <span className="spend-main" style={{ flexGrow: agents.main }} {...tip(main, { focusable: false })}>{main}</span>
        <span className="spend-sub" style={{ flexGrow: agents.subagents }} {...tip(subagents, { focusable: false })}>{subagents}</span>
      </div>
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
