import type { HistoryView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { Heatmap } from '@/dashboard/Heatmap';
import { RangeFrame } from '@/dashboard/RangePicker';

/** When the usage happens: the heatmap across the width. */
export function Activity({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => (
        <CardGrid>
          <Cell span={12}>
            <Heatmap heatmap={loaded.history.activity.heatmap} />
          </Cell>
        </CardGrid>
      )}
    </RangeFrame>
  );
}
