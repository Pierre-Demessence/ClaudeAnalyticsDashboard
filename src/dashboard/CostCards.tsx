import type { Breakdown } from '@/core/breakdown';

import { skillRows } from '@/dashboard/costsData';
import { percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent, formatTokens } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';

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
