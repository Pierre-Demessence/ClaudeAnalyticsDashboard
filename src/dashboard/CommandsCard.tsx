import type { CommandUse } from '@/core/toolUse';

import { formatInteger } from '@/dashboard/format';
import { SortHead } from '@/dashboard/SortHead';
import { formatFailureShare, KIND_LABELS } from '@/dashboard/toolsData';
import '@/dashboard/insights.css';
import '@/dashboard/list.css';
import '@/dashboard/tools.css';

const COLUMNS = [
  { id: 'name', className: 'list-left', label: 'Kind' },
  { id: 'calls', className: 'command-calls', label: 'Calls' },
  { id: 'share', className: 'command-share', label: '% failed' },
];

/** The shell commands by kind, most run first, each with the share that failed. `known` as on the tiles. */
export function CommandsCard({ commands, known }: { commands: readonly CommandUse[]; known: boolean }) {
  const max = Math.max(0, ...commands.map(command => command.calls));
  return (
    <section className="card list-card commands-card">
      <div className="card-head">
        <h2>Shell commands</h2>
      </div>
      {known
        ? (
            <table className="tool-table list-table">
              <SortHead columns={COLUMNS} />
              <tbody>
                {commands.map(command => (
                  <tr key={command.kind}>
                    <th scope="row">
                      <span className="command-first">
                        <span className="tool-name">{KIND_LABELS[command.kind]}</span>
                        <span aria-hidden="true" className="insight-track">
                          <span className="insight-fill" style={{ width: `${command.calls / max * 100}%` }} />
                        </span>
                      </span>
                    </th>
                    <td className="tool-strong">{formatInteger(command.calls)}</td>
                    <td className="secondary">{command.share === undefined ? '—' : formatFailureShare(command.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        : <p className="empty list-none">Not recorded for all of this period.</p>}
    </section>
  );
}
