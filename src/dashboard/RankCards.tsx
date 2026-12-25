import type { ReactNode } from 'react';

import { ChevronRight } from 'lucide-react';
import { useState } from 'react';

import type { UsageAnswers } from '@/core/usageQueries';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { PickedFilters, PickedRanges } from '@/dashboard/tabs';
import type { RankRow } from '@/dashboard/tokensData';
import type { Metric } from '@/dashboard/usageData';

import { ModelBar } from '@/dashboard/CostBars';
import { percentOf } from '@/dashboard/costSplit';
import { formatPercent } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Legend';
import { tabHref } from '@/dashboard/tabs';
import { Toggle } from '@/dashboard/Toggle';
import { branchRanking, entrypointRanking, modelRanking, projectRanking, versionRanking } from '@/dashboard/tokensData';
import { formatAmount } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/summary.css';
import '@/dashboard/rankCards.css';

/** A ranking's card: its title, what sits at the right of it, and its lines. */
export function RankCard({ children, className, head, title }: { children: ReactNode; className: string; head?: ReactNode; title: string }) {
  return (
    <section className={`card rank-card ${className}`}>
      <div className="card-head">
        <h2>{title}</h2>
        {head}
      </div>
      <ul className="rank-rows">{children}</ul>
    </section>
  );
}

/**
 * Lines of a name, a bar split by model and the figure, the bars scaled to the longest. With `href`, each line is one
 * link to its page, ended by a chevron.
 */
function RankLines({ href, metric, rows }: { href?: (row: RankRow) => string; metric: Metric; rows: readonly RankRow[] }) {
  const tip = useTip();
  const format = formatAmount(metric);
  const largest = Math.max(0, ...rows.map(row => row.total));
  // A link is the line's one stop for the keyboard: its parts take the pointer alone.
  const focusable = href ? false : undefined;
  const nameTip = (row: RankRow, focused = focusable) => (row.path === undefined
    ? tip(row.project === undefined ? row.name : `${row.name} ${row.project}`, { focusable: focused, whenClipped: true })
    : tip(row.path, { focusable: focused }));
  const tipOnFocus = (row: RankRow) => {
    const { onBlur, onFocus } = nameTip(row);
    return { onBlur, onFocus };
  };
  return rows.map((row) => {
    const parts = (
      <>
        <span className="rank-name" {...nameTip(row)}>
          {row.name}
          {row.project !== undefined && <span className="rank-of">{` ${row.project}`}</span>}
        </span>
        <span className="rank-track"><ModelBar byModel={row.byModel} focusable={focusable} format={format} width={percentOf(row.total, largest)} /></span>
        <span className="rank-value">{format(row.total)}</span>
      </>
    );
    const className = row.muted ? 'rank-row muted' : 'rank-row';
    if (!href)
      return <li className={className} key={row.id}>{parts}</li>;
    return (
      <li key={row.id}>
        <a className={`${className} rank-link`} href={href(row)} {...tipOnFocus(row)}>
          {parts}
          <ChevronRight aria-hidden="true" size={16} />
        </a>
      </li>
    );
  });
}

/** The period's usage by model family, from rows keyed by model, with the way to the Models page under the same `picked` range and `filters`. */
export function ModelRankCard({ filters, metric = 'tokens', picked, rows }: { filters?: PickedFilters; metric?: Metric; picked?: PickedRanges; rows: readonly UsageQueryRow[] }) {
  const families = modelRanking(rows, metric);
  const format = formatAmount(metric);
  const largest = families[0]?.total ?? 0;
  return (
    <RankCard
      className="rank-models"
      head={(
        <a className="summary-link" href={tabHref('models', picked, filters)}>
          All models
          <ChevronRight aria-hidden="true" size={14} />
        </a>
      )}
      title="By model"
    >
      {families.map(({ series, share, total }) => (
        <li className="rank-row" key={series.family}>
          <span className="rank-name">
            <Swatch series={series} />
            {series.label}
          </span>
          <span className="rank-track"><span className="rank-fill" style={{ background: series.color, width: `${percentOf(total, largest)}%` }} /></span>
          <span className="rank-value">{format(total)}</span>
          <span className="rank-share">{formatPercent(share)}</span>
        </li>
      ))}
    </RankCard>
  );
}

/** The largest projects, with the way to all of them; `picked` carries the range there, and `filters` go with it. */
export function ProjectRankCard({ filters, metric = 'tokens', picked, rows }: { filters?: PickedFilters; metric?: Metric; picked?: PickedRanges; rows: readonly UsageQueryRow[] }) {
  return (
    <RankCard
      className="rank-projects"
      head={(
        <a className="summary-link" href={tabHref('projects', picked, filters)}>
          All projects
          <ChevronRight aria-hidden="true" size={14} />
        </a>
      )}
      title="By project"
    >
      <RankLines href={row => tabHref('projects', picked, filters, row.id)} metric={metric} rows={projectRanking(rows, metric)} />
    </RankCard>
  );
}

/** More branches than the Tokens card names: a project page has no other list of them. */
const PAGE_BRANCHES_SHOWN = 6;

/** A project page's usage by branch: its lines name no project, which would be the same on every one. */
export function BranchRankCard({ metric, rows }: { metric: Metric; rows: readonly UsageQueryRow[] }) {
  return (
    <RankCard className="rank-branches" title="By branch">
      <RankLines metric={metric} rows={branchRanking(rows, metric, PAGE_BRANCHES_SHOWN).map(row => ({ ...row, project: undefined }))} />
    </RankCard>
  );
}

const SPLITS = {
  branch: { query: 'byBranch', rank: branchRanking, title: 'By branch' },
  entrypoint: { query: 'byEntrypoint', rank: entrypointRanking, title: 'By entrypoint' },
  version: { query: 'byVersion', rank: versionRanking, title: 'By version' },
} as const;

type Split = keyof typeof SPLITS;

/** The period's usage by branch, by the client used or by Claude Code version, one at a time. */
export function SplitRankCard({ metric = 'tokens', usage }: { metric?: Metric; usage: UsageAnswers }) {
  const [by, setBy] = useState<Split>('branch');
  const { query, rank, title } = SPLITS[by];
  return (
    <RankCard
      className="rank-splits"
      head={<Toggle label="Rank by" onChange={setBy} options={[['branch', 'Branch'], ['entrypoint', 'Entrypoint'], ['version', 'Version']]} value={by} />}
      title={title}
    >
      <RankLines metric={metric} rows={rank(usage[query] ?? [], metric)} />
    </RankCard>
  );
}
