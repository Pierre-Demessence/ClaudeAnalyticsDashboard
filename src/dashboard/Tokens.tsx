import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { TokensTile } from '@/dashboard/tokensData';
import type { Metric } from '@/dashboard/usageData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { clearFilters, pickedCount } from '@/dashboard/filtersData';
import { formatInteger } from '@/dashboard/format';
import { RangeFrame } from '@/dashboard/RangePicker';
import { ModelRankCard, ProjectRankCard, SplitRankCard } from '@/dashboard/RankCards';
import { tokensTiles } from '@/dashboard/tokensData';
import { TrendTile } from '@/dashboard/TrendTile';
import { UsageChart } from '@/dashboard/UsageChart';
import { formatAmount, metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { ValueCard } from '@/dashboard/ValueCard';
import '@/dashboard/tokens.css';

/** Conversations and prompts are counts; the rest are tokens, or their cost. */
const tileFormat = (id: TokensTile['id'], metric: Metric) => (id === 'conversations' || id === 'prompts' ? formatInteger : formatAmount(metric));

/** The period's usage by kind of token, its conversations and its prompts, each against the previous period. */
function TokenTiles({ view }: { view: LoadedView }) {
  const { previous, range, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  return (
    <section aria-label="Period totals" className="trend-row">
      <div className="trend-grid">
        {tokensTiles({ ctx: view.ctx, metric, previous, range, usage }).map((tile) => {
          const format = tileFormat(tile.id, metric);
          return <TrendTile change={tile.change} className="card" format={format} key={tile.id} label={tile.label} spark={tile.spark} sparkLabels={tile.sparkLabels} value={tile.value === undefined ? '—' : format(tile.value)} />;
        })}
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
        if (breakdown.total.messages === 0)
          return <UsageEmpty />;
        // The period has usage and the totals none of it: the filters leave nothing.
        if (usage.totals?.length === 0)
          return <UsageEmpty onClear={() => clearFilters(loaded)} />;
        const metric = metricOf(loaded.filters?.unit);
        return (
          <>
            <TokenTiles view={loaded} />
            <CardGrid dense>
              <Cell span={8}>
                <UsageChart view={loaded} />
              </Cell>
              <Cell span={4}>
                <div className="token-side">
                  {/* The chart's rows are keyed by model: summed over the range, they are the ranking. */}
                  <ModelRankCard filters={loaded.filters} metric={metric} picked={loaded.picked} rows={usage.chartByDay ?? usage.chartByWeek ?? []} />
                  {/* The plan's cost covers all of the usage: a part of it has no worth to set against it. */}
                  {pickedCount(loaded.filters) === 0 && <ValueCard view={loaded} />}
                </div>
              </Cell>
            </CardGrid>
            <CardGrid>
              <Cell span={6}>
                <ProjectRankCard filters={loaded.filters} metric={metric} picked={loaded.picked} rows={usage.byProject ?? []} />
              </Cell>
              <Cell span={6}>
                <SplitRankCard metric={metric} usage={usage} />
              </Cell>
            </CardGrid>
          </>
        );
      }}
    </RangeFrame>
  );
}
