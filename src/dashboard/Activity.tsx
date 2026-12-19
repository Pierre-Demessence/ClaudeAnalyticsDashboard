import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { Heatmap } from '@/dashboard/Heatmap';
import { RangeFrame } from '@/dashboard/RangePicker';
import { Sessions } from '@/dashboard/Sessions';

/** When the usage happens: the heatmap across the width, then the 5-hour sessions of seven days at a time. */
export function Activity({ summary, view }: { summary: Summary; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => (
        <>
          <CardGrid>
            <Cell span={12}>
              <Heatmap heatmap={loaded.history.activity.heatmap} />
            </Cell>
          </CardGrid>
          <Sessions summary={summary} view={loaded} />
        </>
      )}
    </RangeFrame>
  );
}
