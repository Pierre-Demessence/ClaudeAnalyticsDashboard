import type { WeekRow } from '@/core/weekHistory';

import { formatDateTime, formatDollars, formatDuration, formatInteger } from '@/dashboard/format';
import { LimitHead } from '@/dashboard/LimitCard';
import { Tile } from '@/dashboard/Tile';
import { useTip } from '@/dashboard/useTip';

const TOP_PROJECTS = 4;

interface Props {
  /** Active use (ms) so far in the window; the tile is left out without it. */
  activeMs?: number;
  /** The in-progress row of the week history; none before the window's first message. */
  row?: WeekRow;
}

/** The week in progress: what it cost, how much was done, and where. */
export function ThisWeekCard({ activeMs, row }: Props) {
  const tip = useTip();
  if (!row || row.messages === 0) {
    return (
      <section className="card limit-card">
        <LimitHead title="This week" />
        <p className="empty">No messages this week yet.</p>
      </section>
    );
  }
  const projects = row.projects.slice(0, TOP_PROJECTS);
  const top = Math.max(...projects.map(p => p.cost));
  return (
    <section className="card limit-card">
      <LimitHead title="This week">
        <span className="card-subtitle">{`since ${formatDateTime(row.start)}`}</span>
      </LimitHead>
      <div className="tile-grid">
        <Tile label="API value" value={formatDollars(row.cost)} />
        <Tile foot={row.blockedSessions > 0 ? `${formatInteger(row.blockedSessions)} blocked` : undefined} label="Sessions" value={formatInteger(row.sessions)} />
        <Tile label="Messages" value={formatInteger(row.messages)} />
        {activeMs !== undefined && <Tile label="Active time" value={formatDuration(activeMs)} />}
      </div>
      {projects.length > 0 && (
        <div className="top-projects">
          <span className="tile-label">Top projects</span>
          <ul role="list">
            {projects.map(project => (
              <li key={project.path}>
                <span className="top-project-bar" style={{ width: `${top > 0 ? Math.max(2, Math.round(project.cost / top * 100)) : 0}%` }} />
                <span className="top-project-name" {...tip(project.name, { whenClipped: true })}>{project.name}</span>
                <span className="top-project-cost">{formatDollars(project.cost)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
