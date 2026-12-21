import type { HistoryView } from '@/dashboard/history';

import { SkillCard } from '@/dashboard/CostCards';
import { OutputCard } from '@/dashboard/OutputCards';
import { RangeFrame } from '@/dashboard/RangePicker';

/** What each skill and slash command cost in the period, and what its output went to. */
export function Tools({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {({ history: { breakdown } }) => (
        breakdown.total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : (
              <>
                <SkillCard breakdown={breakdown} />
                <OutputCard output={breakdown.output} thinkingShare={breakdown.thinkingShare} />
              </>
            )
      )}
    </RangeFrame>
  );
}
