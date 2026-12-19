import type { HistoryView } from '@/dashboard/history';

import { ProjectCard } from '@/dashboard/CostCards';
import { RangeFrame } from '@/dashboard/RangePicker';

/** What each project cost in the period. */
export function Projects({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {({ history: { breakdown }, range }) => (
        breakdown.total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : <ProjectCard breakdown={breakdown} key={`${range.from}-${range.to}`} />
      )}
    </RangeFrame>
  );
}
