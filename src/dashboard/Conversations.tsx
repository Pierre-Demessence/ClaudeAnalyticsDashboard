import type { Dispatch, SetStateAction } from 'react';

import { Combobox } from '@base-ui/react/combobox';
import { ArrowDown, ArrowUp, ChevronRight, Search } from 'lucide-react';
import { useState } from 'react';

import type { Spread } from '@/core/spread';
import type { ConversationListState, ConversationRow, SortId } from '@/dashboard/conversationsData';
import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { Sort } from '@/dashboard/listSort';
import type { Column } from '@/dashboard/SortHead';
import type { Metric } from '@/dashboard/usageData';

import { SIZE_EDGES, spreadOf } from '@/core/spread';
import { conversationRows, PHONE_SORTS, shareText, SORT_LABELS, sortConversations, sortedFigure, sortWay } from '@/dashboard/conversationsData';
import { clearFilters } from '@/dashboard/filtersData';
import { formatClock, formatDuration, formatInteger, formatTokenCount, formatUsdAmount, formatWeekdayDate } from '@/dashboard/format';
import { pickSort } from '@/dashboard/listSort';
import { Pager } from '@/dashboard/Pager';
import { RangeFrame } from '@/dashboard/RangePicker';
import { Sheet } from '@/dashboard/Sheet';
import { SortHead } from '@/dashboard/SortHead';
import { tabHref } from '@/dashboard/tabs';
import { TrendTile } from '@/dashboard/TrendTile';
import { cacheHitText, formatAmount, metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/filters.css';
import '@/dashboard/list.css';
import '@/dashboard/conversations.css';

const PER_PAGE = 20;

const BAND_LABELS: Record<Metric, readonly string[]> = {
  cost: ['< $0.50', '$0.50–2', '$2–5', '$5–20', '$20–50', '> $50'],
  tokens: ['< 1m', '1–3m', '3–10m', '10–30m', '30–100m', '> 100m'],
};

const UNIT_WORDS: Record<Metric, string> = { cost: 'cost', tokens: 'tokens' };

/** The median, the 90th percentile and the share of the largest tenth, as written. */
function spreadTexts({ median, p90, topShare }: Spread, metric: Metric) {
  const amount = (value: number | undefined) => (value === undefined ? '—' : formatAmount(metric)(value));
  return { median: amount(median), p90: amount(p90), top: topShare === undefined ? '—' : shareText(topShare, '0%') };
}

/** The desktop's chart of how the conversations' sizes spread, its figures in the header. */
function SpreadCard({ metric, spread }: { metric: Metric; spread: Spread }) {
  const { median, p90, top } = spreadTexts(spread, metric);
  const labels = BAND_LABELS[metric];
  const unit = UNIT_WORDS[metric];
  // Every bar shares one scale.
  const most = Math.max(...spread.bands.flatMap(band => [band.count, band.sum]));
  const bar = (share: number, kind: string) => (
    <span aria-hidden="true" className={`spread-bar ${kind}`}>
      <span>{shareText(share)}</span>
      <span className="spread-fill" style={{ height: share > 0 ? Math.max(2, share / most * 96) : 0 }} />
    </span>
  );
  return (
    <section className="card spread-card">
      <div className="card-head">
        <h2>Conversations by size</h2>
        <span className="card-head-spacer" />
        <p className="spread-stats">
          <span>
            {'Median '}
            <strong>{median}</strong>
          </span>
          <span>
            {'90% under '}
            <strong>{p90}</strong>
          </span>
          <span>
            {'Top 10% '}
            <strong>{spread.topShare === undefined ? top : `${top} of ${unit}`}</strong>
          </span>
        </p>
      </div>
      <div className="spread-body">
        <ul className="spread-plot">
          {spread.bands.map((band, i) => (
            <li className="spread-band" key={labels[i]}>
              {bar(band.count, 'count')}
              {bar(band.sum, 'sum')}
              <span className="visually-hidden">{`${labels[i]!.replace('<', 'Under').replace('>', 'Over')}: ${shareText(band.count, '0%')} of conversations, ${shareText(band.sum, '0%')} of ${unit}`}</span>
            </li>
          ))}
        </ul>
        <div aria-hidden="true" className="spread-axis">
          {labels.map(label => <span key={label}>{label}</span>)}
        </div>
        <ul aria-hidden="true" className="legend">
          <li>
            <span className="spread-key count" />
            % of conversations
          </li>
          <li>
            <span className="spread-key sum" />
            {`% of ${unit}`}
          </li>
        </ul>
      </div>
    </section>
  );
}

/** The phone's three figures. */
function SpreadTiles({ metric, spread }: { metric: Metric; spread: Spread }) {
  const { median, p90, top } = spreadTexts(spread, metric);
  return (
    <div className="spread-tiles">
      <TrendTile className="card" label="Median" value={median} />
      <TrendTile className="card" label="90% under" value={p90} />
      <TrendTile className="card" foot={spread.topShare === undefined ? undefined : `of ${UNIT_WORDS[metric]}`} label="Top 10%" value={top} />
    </div>
  );
}

const column = (id: SortId, className: string, label = SORT_LABELS[id]): Column<SortId> => ({ id, className, label });

/** The table's columns, and the classes that size and align them. */
const COLUMNS: readonly Column<SortId>[] = [
  column('name', 'conversation-name list-left', 'Conversation'),
  column('models', 'conversation-models list-left'),
  column('started', 'conversation-started list-left'),
  column('active', 'conversation-active'),
  column('calls', 'conversation-calls'),
  column('tokens', 'conversation-tokens'),
  column('cost', 'conversation-cost'),
  column('cache', 'conversation-cache'),
  column('subagents', 'conversation-subagents'),
];

interface RowsProps {
  href: PageHref;
  metric: Metric;
  rows: readonly ConversationRow[];
  sort: Sort<SortId>;
}

/** A conversation's page, the list's range and filters kept for the way back. */
type PageHref = (row: ConversationRow) => string;

/**
 * A row opens its page wherever it is clicked: the name's link stretches over it. Without `onSort` the rows keep the
 * order given. A row without a path, on its project's page, gives its name instead, once cut off.
 */
export function ConversationTable({ href, metric, onSort, rows, sort }: RowsProps & { onSort?: (by: SortId) => void }) {
  const tip = useTip();
  const nameTip = ({ name, path }: ConversationRow, focusable?: boolean) => tip(path ?? name, { focusable, whenClipped: path === undefined });
  // The keyboard reaches the link, not the name inside it: the link's focus shows the tooltip too.
  const tipOnFocus = (row: ConversationRow) => {
    const { onBlur, onFocus } = nameTip(row);
    return { onBlur, onFocus };
  };
  return (
    <div className="cost-scroll">
      <table className="cost-table list-table conversation-table">
        <SortHead columns={COLUMNS} end={<td aria-hidden="true" className="row-open" />} onSort={onSort} sort={sort} />
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th className="list-left" scope="row">
                <a className="row-link" href={href(row)} {...tipOnFocus(row)}>
                  <span className="cost-name" {...nameTip(row, false)}>{row.name}</span>
                  {row.place && <small className="cost-place" {...tip(row.place, { focusable: false, whenClipped: true })}>{row.place}</small>}
                </a>
              </th>
              {/* Above the row's link for its tooltip, so it holds one of its own, for the pointer alone. */}
              <td className="conversation-models list-left secondary" {...tip(row.models, { focusable: false, whenClipped: true })}>
                {row.models}
                <a aria-hidden="true" href={href(row)} tabIndex={-1} />
              </td>
              <td className="list-left secondary">
                {formatWeekdayDate(row.started)}
                <span className="conversation-time">{`, ${formatClock(row.started)}`}</span>
              </td>
              <td>{formatDuration(row.activeMs)}</td>
              <td>{formatInteger(row.calls)}</td>
              <td className={metric === 'tokens' ? 'list-unit' : undefined}>{formatTokenCount(row.tokens)}</td>
              <td className={metric === 'cost' ? 'list-unit' : undefined}>{formatUsdAmount(row.cost)}</td>
              <td>{cacheHitText(row)}</td>
              <td>{shareText(row.subagents, '—')}</td>
              <td aria-hidden="true" className="row-open"><ChevronRight size={16} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A tap on a row opens its page, which gives the project's path. `where` names where a titled one ran, before its day. */
export function ConversationRows({ href, metric, rows, sort, where = row => row.project }: RowsProps & { where?: (row: ConversationRow) => string }) {
  return (
    <ul className="list-rows">
      {rows.map(row => (
        <li key={row.id}>
          <a href={href(row)}>
            <span className="list-main">
              <span className="list-title">{row.name}</span>
              {/* Without a title the name already says where it ran. */}
              <span className="list-sub">{row.place ? `${where(row)} · ${formatWeekdayDate(row.started)}` : formatWeekdayDate(row.started)}</span>
            </span>
            <span className="list-value">{sortedFigure(row, sort.by, metric)}</span>
            <ChevronRight aria-hidden="true" size={16} />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The phone's "Sort by": a row per order, the picked one turning round when picked again. */
function SortSheet({ onClose, onSort, open, sort }: { onClose: () => void; onSort: (by: SortId) => void; open: boolean; sort: Sort<SortId> }) {
  const Arrow = sort.up ? ArrowUp : ArrowDown;
  return (
    <Sheet heading={{}} label="Sort by" onClose={onClose} open={open} title="Sort by">
      {PHONE_SORTS.map(id => (
        <button aria-current={sort.by === id ? 'true' : undefined} className="sheet-item sort-item" key={id} onClick={() => onSort(id)} type="button">
          {SORT_LABELS[id]}
          {sort.by === id && (
            <span className="sort-way">
              {sortWay(sort)}
              <Arrow aria-hidden="true" size={16} />
            </span>
          )}
        </button>
      ))}
    </Sheet>
  );
}

interface Props {
  list: ConversationListState;
  onList: Dispatch<SetStateAction<ConversationListState>>;
  phone: boolean;
}

/** The spread of the period's conversations, then all of them: searched, sorted and paged here. */
function ConversationList({ list, onList, phone, view }: Props & { view: LoadedView }) {
  const { breakdown, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  const rows = conversationRows(usage.conversationList ?? [], metric);
  // Base UI's filter, as the filter pickers search: case and accents ignored.
  const { contains } = Combobox.useFilter();
  const [sorting, setSorting] = useState(false);

  const query = list.query.trim();
  const found = query ? rows.filter(row => contains(row.name, query)) : rows;
  const sort: Sort<SortId> = list.sort ?? { by: metric, up: false };
  const sorted = sortConversations(found, sort);
  const resetKey = JSON.stringify([view.range.from, view.range.to, view.filters]);
  const { end, page, pages, setPage, start } = usePage(sorted.length, PER_PAGE, resetKey, [list.page, next => onList(previous => ({ ...previous, page: next }))]);

  if (breakdown.total.messages === 0)
    return <UsageEmpty />;
  // The unfiltered count, not the picked filters: once cleared, they are gone before the answer without them arrives.
  if (rows.length === 0)
    return <UsageEmpty onClear={breakdown.total.conversations > 0 ? () => clearFilters(view) : undefined} />;

  // Another search or order starts at the first page.
  const change = (changed: Partial<ConversationListState>) => onList(previous => ({ ...previous, ...changed, page: { key: resetKey, page: 0 } }));
  const onSort = (by: SortId) => change({ sort: pickSort(sort, by) });
  const spread = spreadOf(rows.map(row => (metric === 'cost' ? row.cost : row.tokens)), SIZE_EDGES[metric]);
  const count = `${formatInteger(rows.length)} ${rows.length === 1 ? 'conversation' : 'conversations'}`;
  const shown = sorted.slice(start, end);
  const Arrow = sort.up ? ArrowUp : ArrowDown;
  const href: PageHref = row => tabHref('conversations', view.picked, view.filters, row.id);

  const search = (
    <label className="filter-search">
      <Search aria-hidden="true" size={phone ? 16 : 14} />
      <input aria-label="Search conversations" onChange={e => change({ query: e.target.value })} placeholder="Search conversations" type="search" value={list.query} />
    </label>
  );
  const card = (
    <section className="card list-card conversation-card">
      <div className="card-head">
        <h2>{query ? `${formatInteger(found.length)} of ${count}` : count}</h2>
        {!phone && (
          <>
            <span className="card-head-spacer" />
            {search}
          </>
        )}
      </div>
      {found.length === 0
        ? <p className="empty conversation-none">No match</p>
        : phone
          ? <ConversationRows href={href} metric={metric} rows={shown} sort={sort} />
          : <ConversationTable href={href} metric={metric} onSort={onSort} rows={shown} sort={sort} />}
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${formatInteger(start + 1)}–${formatInteger(end)} of ${formatInteger(sorted.length)}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Conversation pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );

  if (!phone) {
    return (
      <>
        <SpreadCard metric={metric} spread={spread} />
        {card}
      </>
    );
  }
  return (
    <div className="conversation-phone">
      <SpreadTiles metric={metric} spread={spread} />
      <div className="conversation-find">
        {search}
        <button aria-haspopup="dialog" aria-label={`Sort by: ${SORT_LABELS[sort.by]}, ${sortWay(sort).toLowerCase()}`} className="conversation-sort" onClick={() => setSorting(true)} type="button">
          {SORT_LABELS[sort.by]}
          <Arrow aria-hidden="true" size={14} />
        </button>
      </div>
      {card}
      <SortSheet onClose={() => setSorting(false)} onSort={onSort} open={sorting} sort={sort} />
    </div>
  );
}

/** Every conversation of the period. */
export function Conversations({ view, ...props }: Props & { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => <ConversationList {...props} view={loaded} />}
    </RangeFrame>
  );
}
