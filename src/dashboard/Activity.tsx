import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { Heatmap } from '@/dashboard/Heatmap';
import { defaultView, rangeText } from '@/dashboard/history';
import { RangeFrame } from '@/dashboard/RangePicker';
import { Sessions } from '@/dashboard/Sessions';
import { UsageChart } from '@/dashboard/UsageChart';

/** When the usage happens: the daily chart, the heatmap and the 5-hour sessions. */
export function Activity({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const range = view.range && rangeText(view, '');
  return (
    <RangeFrame view={view}>
      <UsageChart view={view} />
      <Heatmap heatmap={view.history.activity.heatmap} range={range} />
      <Sessions summary={summary} view={view} />
    </RangeFrame>
  );
}
