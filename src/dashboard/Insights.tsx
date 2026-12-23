import type { HistoryView } from '@/dashboard/history';

import { CacheCard, CacheCausesCard, CacheHitCard } from '@/dashboard/CacheCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ContextCard } from '@/dashboard/ContextCard';
import { MessageCostCard } from '@/dashboard/MessageCostCard';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SavingsCard } from '@/dashboard/SavingsCard';
import { SpendCard } from '@/dashboard/SpendCard';
import { TipsCard } from '@/dashboard/TipsCard';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import '@/dashboard/tokens.css';
import '@/dashboard/insights.css';

/** What to change first, then what drives the cost: the cache, the context, what a message costs and who spends it. */
export function Insights({ phone, view }: { phone: boolean; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { activity, breakdown, insights } = loaded.history;
        if (breakdown.total.messages === 0)
          return <UsageEmpty />;
        return (
          <div className="insights-view">
            {/* A card of 5 columns is too narrow for its rows under a grid of 900 px. */}
            <CardGrid dense>
              {insights && (
                <>
                  <Cell span={12}>
                    <TipsCard tips={insights.tips} view={loaded} />
                  </Cell>
                  {phone
                    ? (
                        <>
                          <Cell span={12}>
                            <CacheHitCard insights={insights} view={loaded} />
                          </Cell>
                          <Cell span={12}>
                            <CacheCausesCard insights={insights} />
                          </Cell>
                        </>
                      )
                    : (
                        <Cell span={12}>
                          <CacheCard insights={insights} view={loaded} />
                        </Cell>
                      )}
                  <Cell span={5}>
                    <SavingsCard savings={insights.savings} />
                  </Cell>
                </>
              )}
              <Cell span={12}>
                <ContextCard context={breakdown.context} />
              </Cell>
              <Cell span={12}>
                <MessageCostCard messageCost={activity.messageCost} />
              </Cell>
              <Cell span={12}>
                <SpendCard breakdown={breakdown} />
              </Cell>
            </CardGrid>
          </div>
        );
      }}
    </RangeFrame>
  );
}
