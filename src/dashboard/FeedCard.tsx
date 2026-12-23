import type { Dispatch, SetStateAction } from 'react';

import { ChevronRight } from 'lucide-react';

import type { Insights } from '@/core/insights';
import type { LoadedView } from '@/dashboard/history';
import type { FeedKind, FeedListState, FeedRow } from '@/dashboard/insightsData';

import { formatDateTime, formatDay, formatDayTime, formatInteger, formatUsd, formatWeekdayDate } from '@/dashboard/format';
import { feedRows, plural } from '@/dashboard/insightsData';
import { ListRows } from '@/dashboard/ListRows';
import { Pager } from '@/dashboard/Pager';
import { tabHref } from '@/dashboard/tabs';
import { Toggle } from '@/dashboard/Toggle';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/list.css';
import '@/dashboard/insights.css';

const PER_PAGE = 10;

/** A call is told by its time of day, a conversation by its day. */
interface RowsProps {
  kind: FeedKind;
  rows: readonly FeedRow[];
  href: (sessionId: string) => string;
}

/** A conversation's row opens its page wherever it is clicked: the name's link stretches over it. */
function TableRow({ href, kind, row }: Omit<RowsProps, 'rows'> & { row: FeedRow }) {
  const tip = useTip();
  const nameTip = tip(row.name, { focusable: false, whenClipped: true });
  const when = kind === 'calls' ? formatDateTime(row.ts) : formatWeekdayDate(row.ts);
  const name = (
    <>
      <span className="cost-name" {...nameTip}>{row.name}</span>
      {row.project !== undefined && <small className="cost-place">{row.project}</small>}
      {/* Shown where the When column is not: `insights.css` swaps them by width. */}
      <small className="cost-place feed-under">{when}</small>
    </>
  );
  return (
    <tr className={row.sessionId === undefined ? 'plain' : undefined}>
      <th className="list-left" scope="row">
        {row.sessionId === undefined
          ? name
          // The keyboard reaches the link, not the name inside it: the link's focus shows the name once cut off.
          : <a className="row-link" href={href(row.sessionId)} onBlur={nameTip.onBlur} onFocus={nameTip.onFocus}>{name}</a>}
      </th>
      <td className="list-left secondary feed-when">{when}</td>
      <td className="list-left">{row.why}</td>
      <td className="list-unit">{formatUsd(row.cost)}</td>
      <td aria-hidden="true" className="row-open">{row.sessionId !== undefined && <ChevronRight size={16} />}</td>
    </tr>
  );
}

function FeedTable({ href, kind, rows }: RowsProps) {
  return (
    <div className="cost-scroll">
      <table className="cost-table list-table feed-table">
        <thead>
          <tr>
            <th className="list-left" scope="col"><span className="list-head">Conversation</span></th>
            <th className="list-left feed-when" scope="col"><span className="list-head">When</span></th>
            <th className="list-left feed-why" scope="col"><span className="list-head">Why</span></th>
            <th className="feed-cost" scope="col"><span className="list-head">Cost</span></th>
            <td aria-hidden="true" className="row-open" />
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <TableRow href={href} key={row.id} kind={kind} row={row} />)}
        </tbody>
      </table>
    </div>
  );
}

/** A part of a phone's line that stays whole where the line wraps. */
const whole = (part: string) => part.replaceAll(' ', '\u00A0');

/**
 * A phone's line has no room for the reason of a call beside its project and time: it takes a line of its own. Under a
 * long project name the line wraps, between its parts and never before a dot.
 */
function FeedList({ href, kind, rows }: RowsProps) {
  return (
    <ListRows
      rows={rows.map(({ id, name, cost, project, sessionId, ts, why }) => {
        const when = kind === 'calls' ? formatDayTime(ts) : formatDay(new Date(ts).toISOString());
        return {
          id,
          name,
          href: sessionId === undefined ? undefined : href(sessionId),
          more: kind === 'calls' ? why : undefined,
          sub: [project, whole(when), kind === 'calls' ? undefined : whole(why)].filter(Boolean).join('\u00A0· '),
          value: formatUsd(cost),
        };
      })}
    />
  );
}

interface Props {
  feed: Insights['feed'];
  list: FeedListState;
  onList: Dispatch<SetStateAction<FeedListState>>;
  phone: boolean;
  view: LoadedView;
}

/** The conversations and the calls far above the usual cost: two lists under one switch, costliest first. */
export function FeedCard({ feed, list, onList, phone, view }: Props) {
  // Until one is picked, the conversations; the calls when only they have something to list.
  const kind = list.kind ?? (feed.conversations.length === 0 && feed.calls.length > 0 ? 'calls' : 'conversations');
  const rows = feedRows(feed, kind);
  const resetKey = JSON.stringify([view.range.from, view.range.to, view.filters, kind]);
  const { end, page, pages, setPage, start } = usePage(rows.length, PER_PAGE, resetKey, [list.page, next => onList(previous => ({ ...previous, page: next }))]);
  const href = (sessionId: string) => tabHref('conversations', view.picked, view.filters, sessionId);
  const none = feed.conversations.length === 0 && feed.calls.length === 0;
  const Rows = phone ? FeedList : FeedTable;

  return (
    <section className="card list-card insight-card feed-card">
      <div className="card-head">
        <h2>Far above your usual</h2>
        {!none && (
          <>
            <span className="card-head-spacer" />
            <Toggle
              label="What to list"
              onChange={picked => onList(previous => ({ ...previous, kind: picked }))}
              options={[['conversations', plural(feed.conversations.length, 'conversation')], ['calls', plural(feed.calls.length, 'call')]]}
              value={kind}
            />
          </>
        )}
      </div>
      {rows.length === 0
        // A picked list stays picked when a new range empties it: the other one may still hold some.
        ? <p className="empty insight-none">{`${none ? 'Nothing' : `No ${kind}`} far above your usual in this period.`}</p>
        : <Rows href={href} kind={kind} rows={rows.slice(start, end)} />}
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${formatInteger(start + 1)}–${formatInteger(end)} of ${formatInteger(rows.length)}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Pages of what is far above your usual" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );
}
