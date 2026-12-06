import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ModelBar } from '@/dashboard/CostBars';
import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDateTime, formatDollars, formatDuration, formatPercent } from '@/dashboard/format';
import { defaultView, rangeText } from '@/dashboard/history';
import { SERIES } from '@/dashboard/models';
import { SkillCard } from '@/dashboard/OutputCards';
import { Legend } from '@/dashboard/Patterns';
import { RangeFrame } from '@/dashboard/RangePicker';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import { ValueCard } from '@/dashboard/ValueCard';

/** Whether the range is the current weekly window, the one the weekly limit's % belongs to. */
const isCurrentWeek = ({ choice }: HistoryView) => !choice || (choice.kind === 'preset' && choice.preset === 'week' && choice.back === 0);

/** What the period cost: the projects, the skills and the costliest conversations. */
export function Costs({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const breakdown = view.history.breakdown;
  const { conversations, projects, total } = breakdown;
  const current = summary.current;
  const weeklyPercent = isCurrentWeek(view) && current ? current.estimatedNow ?? current.weekly : undefined;
  const largestProject = projects[0]?.cost ?? 0;
  const tip = useTip();
  const families = new Set(projects.flatMap(p => familySplit(p.byModel).map(part => part.series.family)));

  return (
    <>
      {summary.value && <ValueCard value={summary.value} />}
      <RangeFrame view={view}>
        <p className="breakdown-total">
          {'Total '}
          <strong>{formatDollars(total.cost)}</strong>
          {weeklyPercent !== undefined && ` · ${current?.estimatedNow !== undefined ? '≈ ' : ''}${formatPercent(weeklyPercent)} of the weekly limit`}
        </p>
        {total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : (
              <>
                <CardGrid>
                  <Cell span={6}>
                    <section className="card">
                      <h2>By project</h2>
                      <table className="project-table">
                        <thead>
                          <tr>
                            <th scope="col">Project</th>
                            <th scope="col">Cost by model</th>
                            <th scope="col">Cost</th>
                            <th scope="col">Share</th>
                            <th scope="col">Cache</th>
                          </tr>
                        </thead>
                        <tbody>
                          {projects.map(project => (
                            <tr key={project.path}>
                              <th scope="row" {...tip(project.path)}>{project.name}</th>
                              <td className="project-bar"><ModelBar byModel={project.byModel} width={percentOf(project.cost, largestProject)} /></td>
                              <td><strong>{formatDollars(project.cost)}</strong></td>
                              <td>{formatPercent(percentOf(project.cost, total.cost))}</td>
                              <td className="secondary">{formatPercent(project.cacheShare * 100)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <Legend series={SERIES.filter(s => families.has(s.family))} />
                    </section>
                  </Cell>
                  <Cell span={6}>
                    <SkillCard breakdown={breakdown} />
                  </Cell>
                </CardGrid>

                <section className="card">
                  <div className="card-head">
                    <h2>Most expensive conversations</h2>
                    <span className="card-subtitle">{rangeText(view, 'this week')}</span>
                  </div>
                  <TableScroll>
                    <table className="table conversation-table">
                      <thead>
                        <tr>
                          <th scope="col">Conversation</th>
                          <th scope="col">Started</th>
                          <th scope="col">Duration</th>
                          <th scope="col">Messages</th>
                          <th scope="col">Models</th>
                          <th scope="col">
                            Subagents
                            <InfoTip label="About subagents">Share of the conversation's cost spent by subagents.</InfoTip>
                          </th>
                          <th scope="col">Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conversations.map((c) => {
                          const place = c.branch ? `${c.name} · ${c.branch}` : c.name;
                          return (
                            <tr key={c.sessionId}>
                              <th scope="row" {...tip(c.path)}>
                                {c.title ?? place}
                                {c.title && <small>{place}</small>}
                              </th>
                              <td>{formatDateTime(c.start)}</td>
                              <td>{formatDuration(Date.parse(c.end) - Date.parse(c.start))}</td>
                              <td>{c.messages}</td>
                              <td className="conversation-models"><ModelBar byModel={c.byModel} /></td>
                              <td>{formatPercent(percentOf(c.subagentCost, c.cost))}</td>
                              <td><strong>{formatDollars(c.cost)}</strong></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableScroll>
                </section>
              </>
            )}
      </RangeFrame>
    </>
  );
}
