import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { Heatmap } from '@/dashboard/Heatmap';
import { RangeFrame } from '@/dashboard/RangePicker';
import { Sessions } from '@/dashboard/Sessions';
import { UsageChart } from '@/dashboard/UsageChart';

/** When the usage happens: the daily chart beside the heatmap, then the 5-hour sessions of seven days at a time. */
export function Activity({ summary, view }: { summary: Summary; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => (
        <>
          <CardGrid>
            <Cell span={8}>
              <UsageChart view={loaded} />
            </Cell>
            <Cell span={4}>
              <Heatmap heatmap={loaded.history.activity.heatmap} />
            </Cell>
          </CardGrid>
          <Sessions summary={summary} view={loaded} />
        </>
      )}
    </RangeFrame>
  );
}
