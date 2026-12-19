import type { HistoryView } from '@/dashboard/history';

import { SkillCard } from '@/dashboard/CostCards';
import { RangeFrame } from '@/dashboard/RangePicker';

/** What each skill and slash command cost in the period. */
export function Tools({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {({ history: { breakdown } }) => (
        breakdown.total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : <SkillCard breakdown={breakdown} />
      )}
    </RangeFrame>
  );
}
