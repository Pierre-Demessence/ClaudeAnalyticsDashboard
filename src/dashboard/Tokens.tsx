import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { TokensTile } from '@/dashboard/tokensData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { RangeFrame } from '@/dashboard/RangePicker';
import { ModelRankCard, ProjectRankCard, SplitRankCard } from '@/dashboard/RankCards';
import { tokensTiles } from '@/dashboard/tokensData';
import { TrendTile } from '@/dashboard/TrendTile';
import { UsageChart } from '@/dashboard/UsageChart';
import { ValueCard } from '@/dashboard/ValueCard';
import '@/dashboard/tokens.css';

/** Conversations and prompts are counts; the rest are tokens. */
function tileText({ id, value }: TokensTile): string {
  if (value === undefined)
    return '—';
  return id === 'conversations' || id === 'prompts' ? formatInteger(value) : formatTokenCount(value);
}

/** The period's tokens by kind, its conversations and its prompts, each against the previous period. */
function TokenTiles({ view }: { view: LoadedView }) {
  const { previous, range, usage } = view.history;
  return (
    <section aria-label="Period totals" className="trend-row">
      <div className="trend-grid">
        {tokensTiles({ ctx: view.ctx, previous, range, usage }).map(tile => (
          <TrendTile change={tile.change} className="card" key={tile.id} label={tile.label} spark={tile.spark} value={tileText(tile)} />
        ))}
      </div>
    </section>
  );
}

/** What the period used: the figures, the daily chart, the models, the plan's worth and the rankings. */
export function Tokens({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown, usage } = loaded.history;
        return breakdown.total.messages === 0
          ? (
              <section className="card usage-empty">
                <p className="empty">No usage in this period.</p>
              </section>
            )
          : (
              <>
                <TokenTiles view={loaded} />
                <CardGrid dense>
                  <Cell span={8}>
                    <UsageChart view={loaded} />
                  </Cell>
                  <Cell span={4}>
                    <div className="token-side">
                      {/* The chart's rows are keyed by model: summed over the range, they are the ranking. */}
                      <ModelRankCard rows={usage.chartByDay ?? usage.chartByWeek ?? []} />
                      <ValueCard view={loaded} />
                    </div>
                  </Cell>
                </CardGrid>
                <CardGrid>
                  <Cell span={6}>
                    <ProjectRankCard picked={loaded.picked} rows={usage.byProject ?? []} />
                  </Cell>
                  <Cell span={6}>
                    <SplitRankCard usage={usage} />
                  </Cell>
                </CardGrid>
              </>
            );
      }}
    </RangeFrame>
  );
}
