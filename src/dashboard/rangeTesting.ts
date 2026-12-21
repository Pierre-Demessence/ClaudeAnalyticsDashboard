import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageView } from '@/core/usageQueries';
import type { Summary } from '@/dashboard/api';
import type { HistoryView, LoadedView } from '@/dashboard/history';

import { previousRange, resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { rangeContext } from '@/dashboard/history';

/**
 * For the tabs' tests: the summary of `input` and the view of a tab with `choice` picked, its data from the ranged
 * builders. A tab that reads usage answers names itself in `asked`.
 */
export function viewOver(input: SummaryInput, choice: RangeChoice, onChoose: HistoryView['onChoose'] = () => {}, asked?: UsageView): { summary: Summary; view: LoadedView } {
  const summary: Summary = { ...buildSummary(input), status: {} };
  const ctx = rangeContext(summary);
  const range = resolveRange(choice, ctx);
  const previous = asked ? previousRange(choice, ctx) : undefined;
  return { summary, view: { choice, ctx, history: buildRanged(input, range, undefined, { previous, view: asked }), loading: false, onChoose, range } };
}
