import type { SkillRow } from '@/dashboard/toolsData';
import type { Metric } from '@/dashboard/usageData';

import { formatInteger } from '@/dashboard/format';
import { SortHead } from '@/dashboard/SortHead';
import { formatPart } from '@/dashboard/toolsData';
import { formatAmount } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';
import '@/dashboard/list.css';
import '@/dashboard/tools.css';

/** A skill's share of everything, the readout of its row. */
function Share({ row }: { row: SkillRow }) {
  return (
    <>
      <strong>{row.name}</strong>
      <ul>
        <li>
          Share of the total
          <span>{formatPart(row.share)}</span>
        </li>
      </ul>
    </>
  );
}

/** What ran under each skill and slash command, in the unit, and in how many prompts. */
export function SkillsCard({ metric, rows }: { metric: Metric; rows: readonly SkillRow[] }) {
  const tip = useTip();
  const columns = [
    { id: 'name', className: 'list-left', label: 'Name' },
    { id: 'prompts', className: 'skill-prompts', label: 'Prompts' },
    { id: 'amount', className: 'skill-amount', label: metric === 'cost' ? 'API $' : 'Tokens' },
  ];
  const amount = formatAmount(metric);
  // No skill is not scaled with the others: most often it outweighs them all.
  const max = Math.max(0, ...rows.filter(row => row.kind !== 'none').map(row => row.amount));

  return (
    <section className="card list-card skills-card">
      <div className="card-head">
        <h2>Skills and commands</h2>
      </div>
      {rows.every(row => row.kind === 'none')
        ? <p className="empty list-none">No skill or slash command in this period.</p>
        : (
            <table className="tool-table list-table">
              <SortHead columns={columns} />
              <tbody>
                {rows.map(row => (
                  <tr className={row.kind === 'named' ? undefined : `skill-${row.kind}`} key={`${row.kind} ${row.name}`} {...tip(<Share row={row} />)}>
                    <th scope="row">
                      <span className="skill-first">
                        <span className="tool-name">{row.name}</span>
                        {row.kind !== 'none' && (
                          <span aria-hidden="true" className="insight-track">
                            <span className={row.kind === 'rest' ? 'insight-fill muted' : 'insight-fill'} style={{ width: `${max > 0 ? row.amount / max * 100 : 0}%` }} />
                          </span>
                        )}
                      </span>
                    </th>
                    <td className="secondary">{row.kind === 'none' ? '' : row.prompts === undefined ? '—' : formatInteger(row.prompts)}</td>
                    <td className="tool-strong">{amount(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
    </section>
  );
}
