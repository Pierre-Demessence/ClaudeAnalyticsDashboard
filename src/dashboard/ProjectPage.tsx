import { ChevronRight } from 'lucide-react';
import { useLayoutEffect } from 'react';

import type { HistoryView, LoadedView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ConversationRows, ConversationTable } from '@/dashboard/Conversations';
import { conversationRows, sortConversations } from '@/dashboard/conversationsData';
import { FilterRow } from '@/dashboard/Filters';
import { clearFilters } from '@/dashboard/filtersData';
import { formatInteger, formatLastDay, formatPercent } from '@/dashboard/format';
import { PageHead } from '@/dashboard/PageHead';
import { isMissingProject, lastActive } from '@/dashboard/projectsData';
import { RangeFrame, RangePicker } from '@/dashboard/RangePicker';
import { BranchRankCard } from '@/dashboard/RankCards';
import { tabHref } from '@/dashboard/tabs';
import { projectTiles } from '@/dashboard/tokensData';
import { TrendTile } from '@/dashboard/TrendTile';
import { UsageChart } from '@/dashboard/UsageChart';
import { bucketStarts, cacheHitOf, formatAmount, metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/projectPage.css';

const LARGEST_SHOWN = 5;

/** The period's figures: what it used and its conversations against the previous period, then when and how. */
function Tiles({ view }: { view: LoadedView }) {
  const { previous, project, range, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  const total = usage.totals?.[0];
  const cacheHit = total && cacheHitOf(total);
  const last = lastActive(usage.lastByBranch ?? []);
  const usual = project?.usualCacheHit;
  return (
    <section aria-label="Project totals" className="trend-row">
      <div className="trend-grid five-tiles">
        {projectTiles({ ctx: view.ctx, metric, previous, range, usage }).map((tile) => {
          const format = tile.id === 'conversations' ? formatInteger : formatAmount(metric);
          return <TrendTile change={tile.change} className="card" format={format} key={tile.id} label={tile.label} spark={tile.spark} sparkLabels={tile.sparkLabels} value={format(tile.value)} />;
        })}
        <TrendTile className="card" foot={`of ${bucketStarts(range, view.ctx, 'day', []).length}`} label="Active days" value={formatInteger(usage.activeDays?.[0]?.activeDays ?? 0)} />
        <TrendTile className="card" foot={usual === undefined ? undefined : `your usual ${formatPercent(usual * 100)}`} label="Cache hit" value={cacheHit === undefined ? '—' : formatPercent(cacheHit * 100)} />
        <TrendTile className="card" foot={last?.branch} label="Last active" value={last ? formatLastDay(last.at, view.ctx.now) : '—'} />
      </div>
    </section>
  );
}

/** The project's largest conversations of the period, with the way to all of them under the same range and filters. */
function LargestCard({ pageKey, phone, view }: { pageKey: string; phone: boolean; view: LoadedView }) {
  const metric = metricOf(view.filters?.unit);
  const sort = { by: metric, up: false };
  const all = conversationRows(view.history.usage.conversationList ?? [], metric);
  // Every one ran in this project: a titled one says on which branch, and no row needs the path.
  const rows = sortConversations(all, sort).slice(0, LARGEST_SHOWN).map(row => ({ ...row, path: undefined, place: row.place === undefined ? undefined : row.branch }));
  const href = (row: { id: string }) => tabHref('conversations', view.picked, view.filters, row.id);
  return (
    <section className="card list-card">
      <div className="card-head">
        <h2>Largest conversations</h2>
        <span className="card-head-spacer" />
        <a className="summary-link" href={tabHref('conversations', view.picked, { ...view.filters, projects: [pageKey] })}>
          {phone ? `All ${formatInteger(all.length)}` : 'All in Conversations'}
          <ChevronRight aria-hidden="true" size={14} />
        </a>
      </div>
      {phone
        ? <ConversationRows href={href} metric={metric} rows={rows} sort={sort} where={row => row.place!} />
        : <ConversationTable href={href} metric={metric} rows={rows} sort={sort} />}
    </section>
  );
}

function Content({ pageKey, phone, view }: { pageKey: string; phone: boolean; view: LoadedView }) {
  const { usage } = view.history;
  // The models offered are those of the project's calls in the period, whatever is picked.
  if (usage.modelOptions?.length === 0)
    return <UsageEmpty />;
  if (usage.totals?.length === 0)
    return <UsageEmpty onClear={() => clearFilters(view)} />;
  return (
    <div className="project-page">
      <Tiles view={view} />
      <div className="project-cards">
        <CardGrid dense>
          <Cell span={8}>
            <UsageChart view={view} />
          </Cell>
          <Cell span={4}>
            <BranchRankCard metric={metricOf(view.filters?.unit)} rows={usage.byBranch ?? []} />
          </Cell>
        </CardGrid>
      </div>
      <LargestCard pageKey={pageKey} phone={phone} view={view} />
    </div>
  );
}

interface Props {
  /** The project's key, from the address. */
  pageKey: string;
  phone: boolean;
  view: HistoryView;
}

/**
 * One project over the picked range and filters. On a desktop it heads itself; on a phone the shell's header holds the
 * way back, the name and the path, and its rows the range and the filters.
 */
export function ProjectPage({ pageKey, phone, view }: Props) {
  const tip = useTip();
  const project = view.history?.project;
  const missing = isMissingProject(pageKey, view);

  // Opened from far down the list, it starts at its top.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, []);

  return (
    <>
      {!phone && (
        <>
          <div className="title-row project-title">
            <PageHead href={tabHref('projects', view.picked, view.filters)} list="projects">
              {/* Where the path reads as the name (no directory, names hidden), a tooltip would only repeat the title. */}
              <h1 {...(project && project.path !== project.name ? tip(project.path) : undefined)}>{project?.name ?? 'Project'}</h1>
            </PageHead>
            {!missing && <RangePicker view={view} />}
          </div>
          {!missing && <FilterRow view={view} />}
        </>
      )}
      {missing
        ? <UsageEmpty message="No such project." />
        : (
            <RangeFrame view={view}>
              {loaded => <Content pageKey={pageKey} phone={phone} view={loaded} />}
            </RangeFrame>
          )}
    </>
  );
}
