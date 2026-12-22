import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';

import type { Breakdown } from '@/core/breakdown';

import { ModelBar } from '@/dashboard/CostBars';
import { branchRows, isUniform, skillRows } from '@/dashboard/costsData';
import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatDuration, formatPercent, formatTokens } from '@/dashboard/format';
import { Legend } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';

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
