import type { ReactNode } from 'react';

import { ChevronLeft, ChevronRight, CircleX, LoaderCircle } from 'lucide-react';

import type { PresetId, RangeChoice } from '@/core/range';
import type { HistoryView } from '@/dashboard/history';

import { dayKey } from '@/core/aggregate';
import { customFromRange, PRESETS, rangeLabel, stepRange } from '@/core/range';
import { Toggle } from '@/dashboard/Toggle';

type Selection = 'custom' | PresetId;

const OPTIONS: [Selection, string][] = [...PRESETS.map(({ id, label }): [Selection, string] => [id, label]), ['custom', 'Custom']];

const pickOf = (choice: RangeChoice): Selection => (choice.kind === 'custom' ? 'custom' : choice.preset);

/** The range shared by the history tabs: presets, stepping and custom days. */
export function RangePicker({ view }: { view: HistoryView }) {
  const { choice, ctx, onChoose, range } = view;
  if (!choice || !range)
    return null;
  const previous = stepRange(choice, -1, ctx);
  const next = stepRange(choice, 1, ctx);
  const today = dayKey(ctx.now, ctx.timeZone);

  const pick = (value: Selection) => {
    if (value === 'custom')
      onChoose(customFromRange(range, ctx));
    else
      onChoose({ back: 0, kind: 'preset', preset: value });
  };

  /** Moves the other end along when the dates cross. */
  const setDay = (end: 'from' | 'to', value: string) => {
    if (choice.kind !== 'custom' || value === '')
      return;
    const days = { ...choice, [end]: value };
    if (days.from > days.to)
      days[end === 'from' ? 'to' : 'from'] = value;
    onChoose(days);
  };

  return (
    <div className="range-picker">
      <Toggle label="Range" onChange={pick} options={OPTIONS} value={pickOf(choice)} />
      <div className="range-step">
        <button aria-label="Previous period" className="icon-button" disabled={!previous} onClick={() => previous && onChoose(previous)} type="button">
          <ChevronLeft aria-hidden="true" size={18} />
        </button>
        <span className="range-label">{rangeLabel(range, ctx.timeZone)}</span>
        <button aria-label="Next period" className="icon-button" disabled={!next} onClick={() => next && onChoose(next)} type="button">
          <ChevronRight aria-hidden="true" size={18} />
        </button>
      </div>
      {choice.kind === 'custom' && (
        <div className="range-dates">
          <label>
            From
            <input max={today} onChange={e => setDay('from', e.target.value)} type="date" value={choice.from} />
          </label>
          <label>
            To
            <input max={today} onChange={e => setDay('to', e.target.value)} type="date" value={choice.to} />
          </label>
        </div>
      )}
    </div>
  );
}

/** A history tab's content, dimmed while the range's data is on its way; "Loading…" when none has arrived yet. */
export function RangeFrame({ children, view }: { children: ReactNode; view: HistoryView }) {
  const waiting = view.pending && !view.error;
  return (
    <>
      {view.error && (
        <p className="error" role="alert">
          <CircleX aria-hidden="true" className="icon-inline" size={16} />
          {view.error}
        </p>
      )}
      {view.pending
        ? waiting && (
          <p className="empty" role="status">
            <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
            Loading…
          </p>
        )
        : (
            // After a failure the content still holds the previous range's data: it stays dimmed beside the error.
            <div aria-busy={view.loading} className={view.loading || view.error ? 'range-content loading' : 'range-content'}>
              {children}
            </div>
          )}
    </>
  );
}
