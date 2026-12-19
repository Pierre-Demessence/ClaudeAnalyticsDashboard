import type { HistoryView } from '@/dashboard/history';

import { ConversationCard } from '@/dashboard/CostCards';
import { RangeFrame } from '@/dashboard/RangePicker';

/** The costliest conversations of the period. */
export function Conversations({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown } = loaded.history;
        return breakdown.total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : <ConversationCard breakdown={breakdown} view={loaded} />;
      }}
    </RangeFrame>
  );
}
