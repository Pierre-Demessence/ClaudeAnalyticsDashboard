import type { HistoryView } from '@/dashboard/history';

import { CacheCard } from '@/dashboard/CacheCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ContextCard } from '@/dashboard/ContextCard';
import { MessageCostCard } from '@/dashboard/MessageCostCard';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SpendCard } from '@/dashboard/SpendCard';
import '@/dashboard/tokens.css';

/** What drives the cost: where the context grows, what a message costs, how well the cache holds and who spends it. */
export function Insights({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {({ history: { activity, breakdown } }) => {
        const empty = breakdown.total.messages === 0;
        return (
          <>
            {empty && <p className="empty">No usage in this period.</p>}
            <CardGrid>
              {!empty && (
                <Cell span={12}>
                  <ContextCard context={breakdown.context} />
                </Cell>
              )}
              <Cell span={12}>
                <MessageCostCard messageCost={activity.messageCost} />
              </Cell>
              <Cell span={12}>
                <CacheCard cache={activity.cache} />
              </Cell>
              {!empty && (
                <Cell span={12}>
                  <SpendCard breakdown={breakdown} />
                </Cell>
              )}
            </CardGrid>
          </>
        );
      }}
    </RangeFrame>
  );
}
