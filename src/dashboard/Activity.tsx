import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { Heatmap } from '@/dashboard/Heatmap';
import { defaultView } from '@/dashboard/history';
import { RangeFrame } from '@/dashboard/RangePicker';
import { Sessions } from '@/dashboard/Sessions';
import { UsageChart } from '@/dashboard/UsageChart';

/** When the usage happens: the daily chart beside the heatmap, then the 5-hour sessions of seven days at a time. */
export function Activity({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  return (
    <RangeFrame view={view}>
      <CardGrid>
        <Cell span={8}>
          <UsageChart view={view} />
        </Cell>
        <Cell span={4}>
          <Heatmap heatmap={view.history.activity.heatmap} ranged={view.range !== undefined} />
        </Cell>
      </CardGrid>
      <Sessions summary={summary} view={view} />
    </RangeFrame>
  );
}
