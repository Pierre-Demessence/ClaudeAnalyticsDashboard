import type { ReactNode } from 'react';

import { ChevronLeft, ChevronRight, CircleX, LoaderCircle } from 'lucide-react';

import type { HistoryView, LoadedView } from '@/dashboard/history';

import { dayKey } from '@/core/aggregate';
import { rangeLabel, stepRange } from '@/core/range';
import { OPTIONS, pickOf, pickSelection, setCustomDay } from '@/dashboard/rangePick';
import { Toggle } from '@/dashboard/Toggle';

/** One step back or forward, around the dates of the range shown. */
export function RangeStep({ view }: { view: HistoryView }) {
  const { choice, ctx, onChoose, range } = view;
  if (!choice || !range)
    return null;
  const previous = stepRange(choice, -1, ctx);
  const next = stepRange(choice, 1, ctx);
  return (
    <div className="range-step">
      <button aria-label="Previous period" className="icon-button" disabled={!previous} onClick={() => previous && onChoose(previous)} type="button">
        <ChevronLeft aria-hidden="true" size={18} />
      </button>
      <span className="range-label">{rangeLabel(range, ctx.timeZone)}</span>
      <button aria-label="Next period" className="icon-button" disabled={!next} onClick={() => next && onChoose(next)} type="button">
        <ChevronRight aria-hidden="true" size={18} />
      </button>
    </div>
  );
}

/** The two date fields of a custom range; nothing for a preset. */
export function RangeDates({ view }: { view: HistoryView }) {
  const { choice, ctx } = view;
  if (choice?.kind !== 'custom')
    return null;
  const today = dayKey(ctx.now, ctx.timeZone);
  return (
    <div className="range-dates">
      <label>
        From
        <input max={today} onChange={e => setCustomDay(view, 'from', e.target.value)} type="date" value={choice.from} />
      </label>
      <label>
        To
        <input max={today} onChange={e => setCustomDay(view, 'to', e.target.value)} type="date" value={choice.to} />
      </label>
    </div>
  );
}

/** The range shared by the history tabs: presets, stepping and custom days. */
export function RangePicker({ view }: { view: HistoryView }) {
  const { choice, range } = view;
  if (!choice || !range)
    return null;
  return (
    <div className="range-picker">
      <Toggle label="Range" onChange={value => pickSelection(view, value)} options={OPTIONS} value={pickOf(choice)} />
      <RangeStep view={view} />
      <RangeDates view={view} />
    </div>
  );
}

/** A history tab's content, dimmed while the range's data is on its way; "Loading…" when none has arrived yet. The content is built only once data exists. */
export function RangeFrame({ children, view }: { children: (view: LoadedView) => ReactNode; view: HistoryView }) {
  const { choice, history, range } = view;
  const loaded = choice && history && range ? { ...view, choice, history, range } : undefined;
  return (
    <>
      {view.error && (
        <p className="error" role="alert">
          <CircleX aria-hidden="true" className="icon-inline" size={16} />
          {view.error}
        </p>
      )}
      {loaded
        ? (
            // After a failure the content still holds the previous range's data: it stays dimmed beside the error.
            <div aria-busy={view.loading} className={view.loading || view.error ? 'range-content loading' : 'range-content'}>
              {children(loaded)}
            </div>
          )
        : !view.error && (
            <p className="empty" role="status">
              <LoaderCircle aria-hidden="true" className="icon-inline spin" size={16} />
              Loading…
            </p>
          )}
    </>
  );
}
