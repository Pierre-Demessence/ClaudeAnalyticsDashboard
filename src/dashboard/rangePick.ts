import type { PresetId, RangeChoice } from '@/core/range';
import type { HistoryView } from '@/dashboard/history';

import { customFromRange, PRESETS } from '@/core/range';

export type Selection = 'custom' | PresetId;

/** The presets and Custom, as the desktop picker and the phone's range sheet list them. */
export const OPTIONS: [Selection, string][] = [...PRESETS.map(({ id, label }): [Selection, string] => [id, label]), ['custom', 'Custom']];

export const pickOf = (choice: RangeChoice): Selection => (choice.kind === 'custom' ? 'custom' : choice.preset);

/** Switches the view to a preset, or to the days of the range now shown. */
export function pickSelection(view: HistoryView, value: Selection): void {
  const { choice, ctx, onChoose, range } = view;
  if (!choice || !range)
    return;
  if (value === 'custom')
    onChoose(customFromRange(range, ctx));
  else
    onChoose({ back: 0, kind: 'preset', preset: value });
}

/** Sets one end of a custom range, moving the other end along when the dates cross. */
export function setCustomDay(view: HistoryView, end: 'from' | 'to', value: string): void {
  const { choice, onChoose } = view;
  if (choice?.kind !== 'custom' || value === '')
    return;
  const days = { ...choice, [end]: value };
  if (days.from > days.to)
    days[end === 'from' ? 'to' : 'from'] = value;
  onChoose(days);
}
