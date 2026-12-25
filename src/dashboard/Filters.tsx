import type { RefObject } from 'react';

import { Combobox } from '@base-ui/react/combobox';
import { Check, ChevronDown, ChevronRight, Funnel, Search } from 'lucide-react';
import { useState } from 'react';

import type { FilterKind, FilterOption, PickedText } from '@/dashboard/filtersData';
import type { HistoryView } from '@/dashboard/history';

import { clearFilters, filterKinds, filterOptions, firstOf, NOT_IN_RANGE, pickedCount, pickedText } from '@/dashboard/filtersData';
import { formatTokenCount } from '@/dashboard/format';
import { Sheet } from '@/dashboard/Sheet';
import { Toggle } from '@/dashboard/Toggle';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/filters.css';

const NONE: readonly string[] = [];

const pickedOf = (view: HistoryView, kind: FilterKind) => view.filters?.[kind] ?? NONE;

const pick = (view: HistoryView, kind: FilterKind, values: readonly string[]) => view.onFilter?.({ ...view.filters, [kind]: values });

/** Counts the usage views in tokens or in dollars at API prices. */
export function UnitToggle({ view }: { view: HistoryView }) {
  return (
    <Toggle
      label="Unit"
      onChange={unit => view.onFilter?.({ ...view.filters, unit: unit === 'usd' ? 'usd' : undefined })}
      options={[['tokens', 'Tokens'], ['usd', 'API $']]}
      value={view.filters?.unit ?? 'tokens'}
    />
  );
}

interface PickerProps {
  kind: FilterKind;
  /** The name of the filter. */
  label: string;
  search?: string;
  view: HistoryView;
}

/** A filter's options and what a Combobox over them needs; `first` are listed on top. */
function pickerOf({ kind, search, view }: PickerProps, first: readonly string[]) {
  const picked = pickedOf(view, kind);
  const options = filterOptions(kind, view.history?.usage, picked, view.seen, view.projectPage);
  const byKey = new Map(options?.map(option => [option.key, option]));
  return {
    byKey,
    options,
    picked,
    root: {
      // A list without a search field is not narrowed by what is typed at it.
      filter: search ? undefined : null,
      items: firstOf(options ?? [], first).map(option => option.key),
      multiple: true,
      value: picked as string[],
      itemToStringLabel: (key: string) => `${byKey.get(key)?.name ?? NOT_IN_RANGE} ${byKey.get(key)?.project ?? ''}`,
      onValueChange: (values: string[]) => pick(view, kind, values),
    } as const,
  };
}

/** The search field and the options with their check marks and tokens. */
function OptionList({ byKey, label, options, paths = false, search }: { byKey: ReadonlyMap<string, FilterOption>; label: string; options?: readonly FilterOption[]; paths?: boolean; search?: string }) {
  const tip = useTip();
  let empty = 'No match';
  if (!options)
    empty = 'Loading…';
  else if (options.length === 0)
    empty = 'None in this range';
  return (
    <>
      {search
        ? (
            <label className="filter-search">
              <Search aria-hidden="true" size={14} />
              <Combobox.Input aria-label={search} placeholder={search} />
            </label>
          )
        // The arrow keys and Enter work from the input, so a list too short to search keeps one out of sight.
        : <Combobox.Input aria-label={label} className="visually-hidden" />}
      <Combobox.Empty>
        <p className="filter-empty">{empty}</p>
      </Combobox.Empty>
      <Combobox.List className="filter-list">
        {(key: string) => {
          const option = byKey.get(key);
          const name = option?.name ?? NOT_IN_RANGE;
          // With names hidden the path is the name's own stand-in: nothing for a tooltip to add.
          const path = paths && option?.path !== name ? option?.path : undefined;
          return (
            <Combobox.Item className="filter-option" key={key} value={key}>
              <span aria-hidden="true" className="filter-box">
                <Combobox.ItemIndicator>
                  <Check size={12} strokeWidth={3} />
                </Combobox.ItemIndicator>
              </span>
              <span className={option?.project === undefined ? 'filter-name' : 'filter-name filter-branch'} {...tip(path ?? (option?.project === undefined ? name : `${name} ${option.project}`), { focusable: false, whenClipped: path === undefined })}>
                {option?.project === undefined
                  ? name
                  : (
                      <>
                        <span>{name}</span>
                        <span className="filter-of">{` ${option.project}`}</span>
                      </>
                    )}
              </span>
              {/* A value the range lacks and nobody saw already reads so as its name. */}
              {option?.tokens !== undefined
                ? <span className="filter-value">{formatTokenCount(option.tokens)}</span>
                : option?.name !== undefined && <span className="filter-value absent">{NOT_IN_RANGE}</span>}
            </Combobox.Item>
          );
        }}
      </Combobox.List>
    </>
  );
}

/** What a filter holds, on its button or row: the name, and apart from it the count, which a long name never pushes out. */
function Picked({ name, more, tooltip = false }: PickedText & { tooltip?: boolean }) {
  const tip = useTip();
  return (
    <span className="filter-picked">
      <span className="filter-picked-name" {...(tooltip ? tip(name, { focusable: false, whenClipped: true }) : undefined)}>{name}</span>
      {more !== undefined && <span className="filter-more">{more}</span>}
    </span>
  );
}

/** A filter of the desktop row: its button, and the list it opens with the values picked on top. */
function FilterMenu(props: PickerProps) {
  const { kind, label, search, view } = props;
  // What was picked when the list opened, absent while closed: a value checked in the open list does not move from
  // under the pointer. A closed list is already in the order it opens in, which is where it scrolls to.
  const [atOpen, setAtOpen] = useState<readonly string[]>();
  const { byKey, options, picked, root } = pickerOf(props, atOpen ?? pickedOf(view, kind));
  const text = pickedText(options, picked);
  return (
    <Combobox.Root
      {...root}
      onOpenChange={next => setAtOpen(next ? picked : undefined)}
      open={atOpen !== undefined}
    >
      <Combobox.Trigger aria-label={[label, text.name, text.more].filter(Boolean).join(' ')} className="filter-button" data-set={picked.length > 0 ? '' : undefined}>
        <span className="filter-key">{label}</span>
        <Picked {...text} tooltip />
        <ChevronDown aria-hidden="true" size={14} />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="start" className="filter-positioner" sideOffset={6}>
          <Combobox.Popup aria-label={label} className="filter-popup">
            <OptionList byKey={byKey} label={label} options={options} paths search={search} />
            {picked.length > 0 && (
              <div className="filter-foot">
                <button className="filter-link" onClick={() => pick(props.view, props.kind, [])} type="button">Clear</button>
              </div>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** The desktop's row under the title: the filters, the way to drop them all, and the unit. */
export function FilterRow({ view }: { view: HistoryView }) {
  return (
    <div className="filter-row">
      {filterKinds(view.projectPage, view.modelsPage).map(filter => <FilterMenu key={filter.kind} view={view} {...filter} />)}
      {pickedCount(view.filters, view.projectPage, view.modelsPage) > 0 && <button className="filter-link" onClick={() => clearFilters(view)} type="button">Clear all</button>}
      <span className="filter-spacer" />
      {!view.modelsPage && <UnitToggle view={view} />}
    </div>
  );
}

/** The phone's button to the filters, with how many values are picked at its corner. */
export function FiltersButton({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button aria-haspopup="dialog" aria-label={count > 0 ? `Filters, ${count} set` : 'Filters'} className="filters-button" data-set={count > 0 ? '' : undefined} onClick={onOpen} type="button">
      <Funnel aria-hidden="true" size={18} />
      {count > 0 && <span aria-hidden="true" className="filters-count">{count}</span>}
    </button>
  );
}

/** One filter's list inside the phone's sheet, with the values picked when it opened on top. */
function SheetList(props: PickerProps) {
  const { kind, label, search, view } = props;
  const [first] = useState(() => pickedOf(view, kind));
  const { byKey, options, root } = pickerOf(props, first);
  return (
    <Combobox.Root {...root} inline open>
      <OptionList byKey={byKey} label={label} options={options} search={search} />
    </Combobox.Root>
  );
}

interface FilterSheetProps {
  /** The filter whose list shows; absent for the view's filters. */
  kind?: FilterKind;
  open: boolean;
  stayOpenIn?: RefObject<HTMLElement | null>;
  view?: HistoryView;
  onClose: () => void;
  onKind: (kind: FilterKind | undefined) => void;
}

/** The phone's Filters sheet: a row per filter, each opening its list. */
export function FilterSheet({ kind, onClose, onKind, open, stayOpenIn, view }: FilterSheetProps) {
  const kinds = filterKinds(view?.projectPage, view?.modelsPage);
  const shown = kinds.find(filter => filter.kind === kind);
  const set = shown ? view?.filters?.[shown.kind]?.length : pickedCount(view?.filters, view?.projectPage, view?.modelsPage);
  return (
    <Sheet
      heading={{
        onBack: shown ? () => onKind(undefined) : undefined,
        action: view && set
          ? <button className="filter-link" onClick={() => shown ? pick(view, shown.kind, []) : clearFilters(view)} type="button">{shown ? 'Clear' : 'Clear all'}</button>
          : undefined,
      }}
      label="Filters"
      onClose={onClose}
      open={open}
      stayOpenIn={stayOpenIn}
      title={shown?.label ?? 'Filters'}
    >
      {view && (shown
        ? <SheetList key={shown.kind} view={view} {...shown} />
        : kinds.map(({ kind: id, label }) => {
            const picked = pickedOf(view, id);
            return (
              <button className="sheet-item filter-kind" data-set={picked.length > 0 ? '' : undefined} key={id} onClick={() => onKind(id)} type="button">
                <span>{label}</span>
                <Picked {...pickedText(filterOptions(id, view.history?.usage, picked, view.seen, view.projectPage), picked)} />
                <ChevronRight aria-hidden="true" size={16} />
              </button>
            );
          }))}
    </Sheet>
  );
}
