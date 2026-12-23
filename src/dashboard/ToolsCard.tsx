import type { Dispatch, SetStateAction } from 'react';

import type { Column } from '@/dashboard/SortHead';
import type { ToolColumn, ToolListState, ToolRow } from '@/dashboard/toolsData';
import type { Metric } from '@/dashboard/usageData';

import { formatInteger } from '@/dashboard/format';
import { pickSort } from '@/dashboard/listSort';
import { Pager } from '@/dashboard/Pager';
import { SortHead } from '@/dashboard/SortHead';
import { Toggle } from '@/dashboard/Toggle';
import { formatFailureShare, sortTools } from '@/dashboard/toolsData';
import { formatAmount } from '@/dashboard/usageData';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';
import '@/dashboard/list.css';
import '@/dashboard/tools.css';

const PER_PAGE = 10;

/** The phone's switch, in place of the heads a desktop sorts by. */
const RANKS: ['calls' | 'failed', string][] = [['calls', 'By calls'], ['failed', 'By failed']];

/** A tool's failures by reason, the readout of its row, here and on a conversation's page. */
export function Reasons({ row }: { row: Pick<ToolRow, 'name' | 'reasons'> }) {
  return (
    <>
      <strong>{row.name}</strong>
      <ul>
        {row.reasons.map(reason => (
          <li key={reason.label}>
            {reason.label}
            <span>{formatInteger(reason.count)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

interface Props {
  /** False once too many calls were read without the quality fields: no rank nor count of failures then. */
  known: boolean;
  list: ToolListState;
  metric: Metric;
  onList: Dispatch<SetStateAction<ToolListState>>;
  phone: boolean;
  /** The list is back at its first page when it changes. */
  resetKey: string;
  rows: readonly ToolRow[];
}

/** Each tool with its calls, its failures and its output, ranked and paged. */
export function ToolsCard({ known, list, metric, onList, phone, resetKey, rows }: Props) {
  const tip = useTip();
  // The phone ranks by calls or by failed calls only, largest first.
  let sort = phone ? { by: list.sort.by === 'failed' ? 'failed' as const : 'calls' as const, up: false } : list.sort;
  if (!known && (sort.by === 'failed' || sort.by === 'share'))
    sort = { by: 'calls', up: false };
  const sorted = sortTools(rows, sort);
  const { end, page, pages, setPage, start } = usePage(sorted.length, PER_PAGE, resetKey, [list.page, next => onList(previous => ({ ...previous, page: next }))]);
  // Another order starts at the first page.
  const order = (next: ToolListState['sort']) => onList({ page: { key: resetKey, page: 0 }, sort: next });

  const sorting = (id: ToolColumn) => (phone && sort.by === id ? ' tool-on' : '');
  const columns: Column<'name' | ToolColumn>[] = [
    { id: 'name', className: 'list-left', label: 'Tool', sorts: false },
    { id: 'calls', className: `tool-calls${sorting('calls')}`, label: 'Calls' },
    { id: 'failed', className: `tool-failed${sorting('failed')}`, label: 'Failed', sorts: known },
    { id: 'share', className: 'tool-share', label: '% failed', sorts: known },
    ...(phone ? [] : [{ id: 'output' as const, className: 'tool-output', label: 'Output' }]),
  ];
  const strong = (id: ToolColumn) => (sort.by === id ? 'tool-strong' : undefined);
  const amount = formatAmount(metric);
  // The bar draws the sorted figure; failures are in red.
  const max = Math.max(0, ...rows.map(row => row[sort.by] ?? 0));
  const fill = sort.by === 'failed' || sort.by === 'share' ? 'insight-fill tool-fill-failed' : 'insight-fill';

  return (
    <section className="card list-card tools-card">
      <div className="card-head">
        <h2>Tools</h2>
        <span className="card-head-spacer" />
        {phone && known && rows.length > 0 && <Toggle label="Rank by" onChange={by => order({ by, up: false })} options={RANKS} value={sort.by === 'failed' ? 'failed' : 'calls'} />}
      </div>
      {rows.length === 0
        ? <p className="empty list-none">No tool call in this period.</p>
        : (
            <table className="tool-table list-table">
              <SortHead columns={columns} onSort={phone ? undefined : by => by !== 'name' && order(pickSort(sort, by))} sort={sort} />
              <tbody>
                {sorted.slice(start, end).map((row) => {
                  const reasons = row.reasons.length > 0;
                  const value = row[sort.by] ?? 0;
                  // The readout of a row that has one already gives the whole name.
                  const name = <span className="tool-name" {...reasons ? {} : tip(row.name, { focusable: false, whenClipped: true })}>{row.name}</span>;
                  return (
                    <tr key={row.name} {...reasons ? tip(<Reasons row={row} />) : {}}>
                      <th scope="row">
                        {phone
                          ? (
                              <>
                                {name}
                                <span className="tool-under">{`${amount(row.output)} output`}</span>
                              </>
                            )
                          : (
                              <span className="tool-first">
                                {name}
                                <span aria-hidden="true" className="insight-track">
                                  {value > 0 && <span className={fill} style={{ width: `${value / max * 100}%` }} />}
                                </span>
                              </span>
                            )}
                      </th>
                      <td className={strong('calls')}>{formatInteger(row.calls)}</td>
                      <td className={strong('failed')}>{row.failed === undefined ? '—' : formatInteger(row.failed)}</td>
                      <td>{row.share === undefined ? '—' : formatFailureShare(row.share)}</td>
                      {!phone && <td>{amount(row.output)}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${formatInteger(start + 1)}–${formatInteger(end)} of ${formatInteger(sorted.length)}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Tool pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );
}
