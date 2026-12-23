import type { Dispatch, SetStateAction } from 'react';

import { Cloud } from 'lucide-react';

import type { Overloads } from '@/core/insights';
import type { HistoryView } from '@/dashboard/history';
import type { FeedListState } from '@/dashboard/insightsData';

import { CacheCard, CacheCausesCard, CacheHitCard } from '@/dashboard/CacheCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ContextCard } from '@/dashboard/ContextCard';
import { FeedCard } from '@/dashboard/FeedCard';
import { clearFilters } from '@/dashboard/filtersData';
import { FirstCallCard } from '@/dashboard/FirstCallCard';
import { formatClock, formatInteger, formatWeekdayDate } from '@/dashboard/format';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SavingsCard } from '@/dashboard/SavingsCard';
import { SpendCard } from '@/dashboard/SpendCard';
import { TipsCard } from '@/dashboard/TipsCard';
import { metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import '@/dashboard/insights.css';

/** How often the server was too busy for a request over the range, and when last. */
function OverloadLine({ overloads: { count, last } }: { overloads: Overloads }) {
  const times = count === 1 ? 'once,' : `${formatInteger(count)} times, last`;
  return (
    <p className="overload-line">
      <Cloud aria-hidden="true" size={16} />
      {`Claude was overloaded ${times} on ${formatWeekdayDate(last)} at ${formatClock(last)}.`}
    </p>
  );
}

interface Props {
  /** The feed's list and page, held by the app: they outlive the tab. */
  list: FeedListState;
  onList: Dispatch<SetStateAction<FeedListState>>;
  phone: boolean;
  view: HistoryView;
}

/** What to change first, then what drives the cost: the cache, the context, who spends it and what stands out. */
export function Insights({ list, onList, phone, view }: Props) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown, insights, usage } = loaded.history;
        if (breakdown.total.messages === 0 || !insights)
          return <UsageEmpty />;
        // The period has usage and its agents none of it: the filters leave nothing.
        if (usage.byAgent?.length === 0)
          return <UsageEmpty onClear={() => clearFilters(loaded)} />;
        const metric = metricOf(loaded.filters?.unit);
        return (
          <div className="insights-view">
            {/* A card of 5 columns is too narrow for its rows under a grid of 900 px. */}
            <CardGrid dense>
              {insights.overloads && (
                <Cell span={12}>
                  <OverloadLine overloads={insights.overloads} />
                </Cell>
              )}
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
              <Cell span={7}>
                <FirstCallCard baseline={insights.baseline} phone={phone} view={loaded} />
              </Cell>
              <Cell span={5}>
                <SpendCard metric={metric} phone={phone} rows={usage.byAgent ?? []} />
              </Cell>
              <Cell span={7}>
                <ContextCard carrying={insights.carrying} metric={metric} />
              </Cell>
              <Cell span={12}>
                <FeedCard feed={insights.feed} list={list} onList={onList} phone={phone} view={loaded} />
              </Cell>
            </CardGrid>
          </div>
        );
      }}
    </RangeFrame>
  );
}
