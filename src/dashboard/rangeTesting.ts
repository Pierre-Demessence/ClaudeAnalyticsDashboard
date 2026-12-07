import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { Summary } from '@/dashboard/api';
import type { HistoryView, LoadedView } from '@/dashboard/history';

import { resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { rangeContext } from '@/dashboard/history';

/** For the tabs' tests: the summary of `input` and the view of a tab with `choice` picked, its data from the ranged builders. */
export function viewOver(input: SummaryInput, choice: RangeChoice, onChoose: HistoryView['onChoose'] = () => {}): { summary: Summary; view: LoadedView } {
  const summary: Summary = { ...buildSummary(input), status: {} };
  const range = resolveRange(choice, rangeContext(summary));
  return { summary, view: { choice, ctx: rangeContext(summary), history: buildRanged(input, range), loading: false, onChoose, range } };
}
