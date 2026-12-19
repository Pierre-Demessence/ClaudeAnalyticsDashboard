import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';

import type { Breakdown } from '@/core/breakdown';
import type { LoadedView } from '@/dashboard/history';

import { ModelBar } from '@/dashboard/CostBars';
import { branchRows, isUniform, skillRows } from '@/dashboard/costsData';
import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDateTime, formatDollars, formatDuration, formatInteger, formatPercent, formatTokens } from '@/dashboard/format';
import { Legend } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { Pager } from '@/dashboard/Pager';
import { InfoTip } from '@/dashboard/Tip';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';

const CONVERSATIONS_PER_PAGE = 10;

/** The legend of the model families drawn in `byModels`. */
function ModelLegend({ byModels }: { byModels: Record<string, number>[] }) {
  const families = new Set(byModels.flatMap(byModel => familySplit(byModel).map(part => part.series.family)));
  return <Legend series={SERIES.filter(s => families.has(s.family))} />;
}

/**
 * Cost per project, with the share of the period's cost, of the input read
 * from the cache, and its active time. A project with more than one row of branches opens to them;
 * a period with a single project starts open.
 */
export function ProjectCard({ breakdown }: { breakdown: Breakdown }) {
  const tip = useTip();
  const { projects, total } = breakdown;
  const largest = projects[0]?.cost ?? 0;
  const showCache = !isUniform(projects.map(project => formatPercent(project.cacheShare * 100)));
  const branches = projects.map(project => branchRows(project));
  const canOpen = branches.map(rows => rows.length > 1);
  const anyCanOpen = canOpen.some(Boolean);
  // Only what the user toggled; the rest follows the period shown. Projects.tsx remounts the card per range, since a path (a Hide names label) can name another project in the next one.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const isOpenAt = (path: string) => chosen.get(path) ?? projects.length === 1;
  const toggle = (path: string) => setChosen(new Map(chosen).set(path, !isOpenAt(path)));

  return (
    <section className="card cost-card">
      <div className="card-head">
        <h2>By project</h2>
        <span className="card-subtitle">{projects.length === 1 ? '1 project' : `${projects.length} projects`}</span>
      </div>
      <div className="cost-scroll">
        <table className="cost-table project-table">
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th className="cost-bar" scope="col">Cost by model</th>
              <th scope="col">Cost</th>
              <th scope="col">Share</th>
              {showCache && <th scope="col">Cache</th>}
              <th scope="col">Active time</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((project, index) => {
              const isOpen = canOpen[index]! && isOpenAt(project.path);
              return (
                <Fragment key={project.path}>
                  <tr>
                    <th scope="row">
                      <span className="cost-row-head">
                        {anyCanOpen && (canOpen[index]
                          ? (
                              <button aria-expanded={isOpen} aria-label={`Branches of ${project.name}`} className="cost-toggle" onClick={() => toggle(project.path)} type="button">
                                <ChevronRight aria-hidden="true" size={16} />
                              </button>
                            )
                          : <span className="cost-toggle" />)}
                        <span className="cost-name" {...tip(project.path)}>{project.name}</span>
                      </span>
                    </th>
                    <td className="cost-bar"><ModelBar byModel={project.byModel} width={Math.max(2, percentOf(project.cost, largest))} /></td>
                    <td className="cost-cost">{formatDollars(project.cost)}</td>
                    <td className="cost-meta cost-of-cost cost-more">{formatPercent(percentOf(project.cost, total.cost))}</td>
                    {showCache && <td className="cost-meta cost-from-cache cost-more">{formatPercent(project.cacheShare * 100)}</td>}
                    <td className="cost-meta cost-active">{formatDuration(project.activeMs)}</td>
                  </tr>
                  {isOpen && branches[index]!.map(row => (
                    <tr className={row.muted ? 'cost-branch cost-muted' : 'cost-branch'} key={row.name}>
                      <th scope="row"><span className="cost-name" {...tip(row.name, { whenClipped: true })}>{row.name}</span></th>
                      <td className="cost-bar">{row.byModel && <ModelBar byModel={row.byModel} width={Math.max(2, percentOf(row.cost, largest))} />}</td>
                      <td className="cost-cost">{formatDollars(row.cost)}</td>
                      <td className="cost-meta cost-of-cost">{formatPercent(percentOf(row.cost, total.cost))}</td>
                      {showCache && <td />}
                      <td />
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <ModelLegend byModels={projects.map(project => project.byModel)} />
    </section>
  );
}

/** Cost and output tokens per skill or slash command, with the rest grouped and the cost under no skill last. */
export function SkillCard({ breakdown }: { breakdown: Breakdown }) {
  const tip = useTip();
  const { skills, total } = breakdown;
  const rows = skillRows(breakdown);
  const largest = Math.max(...rows.filter(row => row.scaled).map(row => row.cost));

  return (
    <section className="card cost-card">
      <div className="card-head">
        <h2>By skill or command</h2>
        <span className="card-subtitle">{`${formatTokens(breakdown.output.total)} output tokens`}</span>
        <InfoTip label="About tokens and cost">
          {'A skill or slash command counts the messages after it, until your next prompt.\nTokens are output only.'}
        </InfoTip>
      </div>
      {skills.length === 0
        ? <p className="empty">No skill or slash command in this period.</p>
        : (
            <div className="cost-scroll">
              <table className="cost-table">
                <thead>
                  <tr>
                    <th scope="col">Skill or command</th>
                    <th className="cost-bar" scope="col"><span className="visually-hidden">Relative cost</span></th>
                    <th scope="col">Output</th>
                    <th scope="col">Cost</th>
                    <th scope="col">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr className={row.muted ? 'cost-muted' : undefined} key={row.name}>
                      <th scope="row"><span className="cost-name" {...tip(row.name, { whenClipped: true })}>{row.name}</span></th>
                      <td className="cost-bar">
                        {row.scaled && <span className="share-track"><span className="share-fill" style={{ width: `${Math.max(2, percentOf(row.cost, largest))}%` }} /></span>}
                      </td>
                      <td className="cost-meta cost-output cost-more">{formatTokens(row.output)}</td>
                      <td className="cost-cost">{formatDollars(row.cost)}</td>
                      <td className="cost-meta">{formatPercent(percentOf(row.cost, total.cost))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}

/** The costliest conversations of the range, ten a page. */
export function ConversationCard({ breakdown, view }: { breakdown: Breakdown; view: LoadedView }) {
  const tip = useTip();
  const { conversations, total } = breakdown;
  const { end, page, pages, setPage, start } = usePage(conversations.length, CONVERSATIONS_PER_PAGE, `${view.range.from}-${view.range.to}`);
  const shares = conversations.map(c => formatPercent(percentOf(c.subagentCost, c.cost)));
  const showSubagents = !isUniform(shares);

  return (
    <section className="card cost-card">
      <div className="card-head">
        <h2>Most expensive conversations</h2>
        <span className="card-subtitle">
          {conversations.length < total.conversations
            ? `${conversations.length} of ${formatInteger(total.conversations)} conversations`
            : `${conversations.length} ${conversations.length === 1 ? 'conversation' : 'conversations'}`}
        </span>
      </div>
      <div className="cost-scroll">
        <table className="cost-table conversation-table">
          <thead>
            <tr>
              <th scope="col">Conversation</th>
              <th scope="col">Started</th>
              <th scope="col">Active time</th>
              <th scope="col">Messages</th>
              <th className="cost-bar" scope="col">Models</th>
              {showSubagents && (
                <th scope="col">
                  Subagents
                </th>
              )}
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {conversations.slice(start, end).map((c, index) => {
              const place = c.branch ? `${c.name} · ${c.branch}` : c.name;
              // Under the title, after where it ran; a conversation without a title shows the place as its name.
              const detail = [c.title && place, c.skills.join(', ')].filter(Boolean).join(' · ');
              return (
                <tr key={c.sessionId}>
                  <th scope="row">
                    <span className="cost-name" {...tip(c.path)}>{c.title ?? place}</span>
                    {detail && <small className="cost-place" {...tip(detail, { whenClipped: true })}>{detail}</small>}
                  </th>
                  <td className="cost-meta cost-more">{formatDateTime(c.start)}</td>
                  <td className="cost-meta cost-active cost-more">{formatDuration(c.activeMs)}</td>
                  <td className={showSubagents ? 'cost-meta cost-messages cost-more' : 'cost-meta cost-messages'} data-unit={c.messages === 1 ? 'message' : 'messages'}>{c.messages}</td>
                  <td className="cost-bar"><ModelBar byModel={c.byModel} /></td>
                  {showSubagents && <td className="cost-meta cost-subagents">{shares[start + index]}</td>}
                  <td className="cost-cost">{formatDollars(c.cost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ModelLegend byModels={conversations.map(c => c.byModel)} />
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${start + 1}–${end} of ${conversations.length}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Conversation pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );
}
