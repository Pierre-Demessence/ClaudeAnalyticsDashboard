import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CacheCard } from '@/dashboard/CacheCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ContextCard } from '@/dashboard/ContextCard';
import { ShareBars } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { defaultView, rangeText } from '@/dashboard/history';
import { MessageCostCard } from '@/dashboard/MessageCostCard';
import { ModelRatiosCard } from '@/dashboard/ModelRatios';
import { OutputCard } from '@/dashboard/OutputCards';
import { RangeFrame } from '@/dashboard/RangePicker';

const SURFACES: Record<string, string> = {
  'claude-desktop': 'Desktop',
  'claude-vscode': 'VS Code',
  'cli': 'Terminal',
  'sdk-py': 'Python SDK',
  'sdk-ts': 'TypeScript SDK',
};

const EFFORTS: Record<string, string> = { high: 'High', low: 'Low', max: 'Max', medium: 'Medium', xhigh: 'Extra high' };

/** Where the tokens go: the cache, the cost per message, the output, the context, the agents and the models' ratios. */
export function Tokens({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const { activity, breakdown } = view.history;
  const { agents, effort, subagentTypes, surfaces, total } = breakdown;
  const range = view.range && rangeText(view, '');
  const effortTotal = effort.reduce((sum, e) => sum + e.cost, 0);

  return (
    <RangeFrame view={view}>
      <CardGrid>
        <Cell span={6}>
          <CacheCard cache={activity.cache} range={range} />
        </Cell>
        <Cell span={6}>
          <MessageCostCard messageCost={activity.messageCost} range={range} />
        </Cell>
      </CardGrid>
      {total.messages === 0
        ? <p className="empty">No usage in this period.</p>
        : (
            <>
              <CardGrid>
                <Cell span={4}>
                  <section className="card">
                    <h2>Main agent vs subagents</h2>
                    <span className="agent-bar" role="img" aria-label={`Main agent ${formatPercent(percentOf(agents.main, total.cost))}, subagents ${formatPercent(percentOf(agents.subagents, total.cost))}`}>
                      <span className="agent-main" style={{ flexGrow: agents.main }} />
                      <span className="agent-sub" style={{ flexGrow: agents.subagents }} />
                    </span>
                    <p className="agent-labels">
                      <span>
                        <span className="legend-swatch agent-main" />
                        {'Main '}
                        <strong>{formatPercent(percentOf(agents.main, total.cost))}</strong>
                        {` · ${formatDollars(agents.main)}`}
                      </span>
                      <span>
                        <span className="legend-swatch agent-sub" />
                        {'Subagents '}
                        <strong>{formatPercent(percentOf(agents.subagents, total.cost))}</strong>
                        {` · ${formatDollars(agents.subagents)}`}
                      </span>
                    </p>
                    {subagentTypes.length > 0 && (
                      <>
                        <p className="note">Share of the subagents' cost, by type.</p>
                        <ShareBars rows={subagentTypes.map(s => ({ cost: s.cost, label: s.type ?? 'Unknown' }))} total={agents.subagents} />
                      </>
                    )}
                  </section>
                </Cell>

                <Cell span={4}>
                  <section className="card">
                    <h2>By effort level</h2>
                    <p className="note">Share of the main agent's cost; subagents record no effort.</p>
                    {effort.length === 0
                      ? <p className="note">No effort level recorded in this period.</p>
                      : <ShareBars rows={effort.map(e => ({ cost: e.cost, label: EFFORTS[e.level] ?? e.level }))} total={effortTotal} />}
                    <p className="note">
                      {'Thinking is '}
                      <strong>{formatPercent(breakdown.thinkingShare * 100)}</strong>
                      {' of output tokens, subagents included.'}
                    </p>
                  </section>
                </Cell>

                <Cell span={4}>
                  <section className="card">
                    <h2>By surface</h2>
                    <ShareBars
                      rows={surfaces.map(s => ({ cost: s.cost, label: s.entrypoint ? SURFACES[s.entrypoint] ?? s.entrypoint : 'Unknown', title: s.entrypoint }))}
                      total={total.cost}
                    />
                  </section>
                </Cell>

                <Cell span={6}>
                  <OutputCard output={breakdown.output} />
                </Cell>
                <Cell span={6}>
                  <ContextCard context={breakdown.context} />
                </Cell>
              </CardGrid>

              <ModelRatiosCard ratios={summary.modelRatios} />
            </>
          )}
    </RangeFrame>
  );
}
