import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { TokensTile } from '@/dashboard/tokensData';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { OutputCard } from '@/dashboard/OutputCards';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SpendCard } from '@/dashboard/SpendCard';
import { tokensTiles } from '@/dashboard/tokensData';
import { TrendTile } from '@/dashboard/TrendTile';
import { UsageChart } from '@/dashboard/UsageChart';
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

/** What the period used: the figures, the daily chart, where the output goes and who spends it. */
export function Tokens({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown } = loaded.history;
        return breakdown.total.messages === 0
          ? (
              <section className="card usage-empty">
                <p className="empty">No usage in this period.</p>
              </section>
            )
          : (
              <>
                <TokenTiles view={loaded} />
                <CardGrid>
                  <Cell span={12}>
                    <UsageChart view={loaded} />
                  </Cell>
                </CardGrid>
                <CardGrid>
                  <Cell span={6}>
                    <OutputCard output={breakdown.output} thinkingShare={breakdown.thinkingShare} />
                  </Cell>
                  <Cell span={6}>
                    <SpendCard breakdown={breakdown} />
                  </Cell>
                </CardGrid>
              </>
            );
      }}
    </RangeFrame>
  );
}
