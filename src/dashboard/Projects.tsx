import type { Dispatch, SetStateAction } from 'react';

import { ChevronRight, Download } from 'lucide-react';

import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { Sort } from '@/dashboard/listSort';
import type { ProjectListState, ProjectRow, ProjectSortId } from '@/dashboard/projectsData';
import type { Column } from '@/dashboard/SortHead';
import type { Metric } from '@/dashboard/usageData';

import { saveCsv } from '@/dashboard/csv';
import { clearFilters } from '@/dashboard/filtersData';
import { formatInteger, formatLastDay, formatTokenCount, formatUsdAmount } from '@/dashboard/format';
import { pickSort } from '@/dashboard/listSort';
import { Pager } from '@/dashboard/Pager';
import { projectRows, projectsCsv, sortProjects } from '@/dashboard/projectsData';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SortHead } from '@/dashboard/SortHead';
import { tabHref } from '@/dashboard/tabs';
import { cacheHitText, formatAmount, metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/list.css';
import '@/dashboard/projects.css';

const PER_PAGE = 20;

/** The table's columns, and the classes that size and align them. */
const COLUMNS: readonly Column<ProjectSortId>[] = [
  { id: 'name', className: 'project-name list-left', label: 'Project' },
  { id: 'conversations', className: 'project-conversations', label: 'Conversations' },
  { id: 'days', className: 'project-days', label: 'Active days' },
  { id: 'tokens', className: 'project-tokens', label: 'Tokens' },
  { id: 'cost', className: 'project-cost', label: 'Cost' },
  { id: 'cache', className: 'project-cache', label: 'Cache hit' },
  { id: 'last', className: 'project-last', label: 'Last active' },
];

interface RowsProps {
  /** A project's page, the list's range and filters kept for the way back. */
  metric: Metric;
  href: (row: ProjectRow) => string;
  /** When the data was built, against which a last day reads "Today". */
  now: number;
  rows: readonly ProjectRow[];
}

/** A row opens its page wherever it is clicked: the name's link stretches over it. */
function ProjectTable({ href, metric, now, onSort, rows, sort }: RowsProps & { onSort: (by: ProjectSortId) => void; sort: Sort<ProjectSortId> }) {
  const tip = useTip();
  // A name's tooltip gives its path; where the two read the same (a folder without a directory, names hidden), only
  // once the name is cut off.
  const pathTip = ({ name, path }: ProjectRow, focusable?: boolean) => tip(path, { focusable, whenClipped: path === name });
  // The keyboard reaches the link, not the name inside it: the link's focus shows the path too.
  const pathOnFocus = (row: ProjectRow) => {
    const { onBlur, onFocus } = pathTip(row);
    return { onBlur, onFocus };
  };
  return (
    <div className="cost-scroll">
      <table className="cost-table list-table project-table">
        <SortHead columns={COLUMNS} end={<td aria-hidden="true" className="row-open" />} onSort={onSort} sort={sort} />
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th className="list-left" scope="row">
                <a className="row-link" href={href(row)} {...pathOnFocus(row)}>
                  <span className="cost-name" {...pathTip(row, false)}>{row.name}</span>
                </a>
              </th>
              <td>{formatInteger(row.conversations)}</td>
              <td>{formatInteger(row.activeDays)}</td>
              <td className={metric === 'tokens' ? 'list-unit' : undefined}>{formatTokenCount(row.tokens)}</td>
              <td className={metric === 'cost' ? 'list-unit' : undefined}>{formatUsdAmount(row.cost)}</td>
              <td>{cacheHitText(row)}</td>
              <td className="secondary">{formatLastDay(row.lastCall, now)}</td>
              <td aria-hidden="true" className="row-open"><ChevronRight size={16} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A tap on a row opens its page, which gives the project's path. */
function ProjectRows({ href, metric, now, rows }: RowsProps) {
  return (
    <ul className="list-rows">
      {rows.map(row => (
        <li key={row.id}>
          <a href={href(row)}>
            <span className="list-main">
              <span className="list-title">{row.name}</span>
              <span className="list-sub">{`${formatInteger(row.conversations)} ${row.conversations === 1 ? 'conversation' : 'conversations'} · ${formatLastDay(row.lastCall, now, 'today')}`}</span>
            </span>
            <span className="list-value">{formatAmount(metric)(metric === 'cost' ? row.cost : row.tokens)}</span>
            <ChevronRight aria-hidden="true" size={16} />
          </a>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  list: ProjectListState;
  onList: Dispatch<SetStateAction<ProjectListState>>;
  phone: boolean;
}

/** Every project of the period: sorted and paged here. */
function ProjectList({ list, onList, phone, view }: Props & { view: LoadedView }) {
  const { breakdown, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  const rows = projectRows(usage.projectList ?? []);
  // The phone has no control to sort with: it keeps the largest first.
  const sort: Sort<ProjectSortId> = (phone ? undefined : list.sort) ?? { by: metric, up: false };
  const sorted = sortProjects(rows, sort);
  const resetKey = JSON.stringify([view.range.from, view.range.to, view.filters]);
  const { end, page, pages, setPage, start } = usePage(sorted.length, PER_PAGE, resetKey, [list.page, next => onList(previous => ({ ...previous, page: next }))]);

  if (breakdown.total.messages === 0)
    return <UsageEmpty />;
  // Every call has a project: without one, the filters leave the calls out.
  if (rows.length === 0)
    return <UsageEmpty onClear={() => clearFilters(view)} />;

  // Another order starts at the first page.
  const onSort = (by: ProjectSortId) => onList({ page: { key: resetKey, page: 0 }, sort: pickSort(sort, by) });
  const download = () => saveCsv('projects', view.range, view.ctx.timeZone, projectsCsv(sorted, view.ctx.timeZone));
  const shown = sorted.slice(start, end);
  const href = (row: ProjectRow) => tabHref('projects', view.picked, view.filters, row.id);

  return (
    <section className="card list-card">
      <div className="card-head">
        <h2>{`${formatInteger(rows.length)} ${rows.length === 1 ? 'project' : 'projects'}`}</h2>
        <span className="card-head-spacer" />
        <button aria-label="Download CSV" className="icon-button" onClick={download} type="button">
          <Download aria-hidden="true" size={15} />
        </button>
      </div>
      {phone
        ? <ProjectRows href={href} metric={metric} now={view.ctx.now} rows={shown} />
        : <ProjectTable href={href} metric={metric} now={view.ctx.now} onSort={onSort} rows={shown} sort={sort} />}
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${formatInteger(start + 1)}–${formatInteger(end)} of ${formatInteger(sorted.length)}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Project pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );
}

export function Projects({ view, ...props }: Props & { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => <ProjectList {...props} view={loaded} />}
    </RangeFrame>
  );
}
