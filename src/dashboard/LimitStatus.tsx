import { CircleCheck, Info, TriangleAlert } from 'lucide-react';

import type { Verdict } from '@/dashboard/verdict';

import { formatClock, formatCountdown, formatPercent, formatRelative, formatResets } from '@/dashboard/format';
import { useTip } from '@/dashboard/useTip';
import { statusLabel } from '@/dashboard/verdict';

// The pieces of the limits at a glance, shared by the status bar and Summary's Limits card; `limitStatusData.ts` decides what they say.

interface MiniMeterProps {
  /** Phone: fills its row instead of keeping the bar's width. */
  block?: boolean;
  label: string;
  /** Leaves out the line at 100%, which the phone's 5-hour row does not draw. */
  noLimitLine?: boolean;
  /** Projected % at the reset; drawn past the used part. */
  projected?: number;
  used: number;
}

/** A small bar: the used part, the projection hatched, the part past 100% in red hatching, and the limit as a line. */
export function MiniMeter({ block, label, noLimitLine, projected, used }: MiniMeterProps) {
  const end = Math.max(100, projected ?? 0, used);
  const scale = end * 1.06;
  const at = (value: number) => `${Math.round(value / scale * 1000) / 10}%`;
  const projectedUpTo = Math.min(projected ?? 0, 100);
  const over = Math.max(0, (projected ?? 0) - 100, used - 100);
  return (
    <span aria-label={label} className={block ? 'mini-meter mini-meter-block' : 'mini-meter'} role="img">
      <span className="mini-used" style={{ width: at(Math.min(used, 100)) }} />
      {projected !== undefined && projectedUpTo > used && (
        <span className="mini-projected" style={{ left: at(used), width: `${Math.round((projectedUpTo - used) / scale * 1000) / 10}%` }} />
      )}
      {over > 0 && <span className="mini-over" style={{ left: at(100), width: `${Math.round(over / scale * 1000) / 10}%` }} />}
      {!noLimitLine && <span className="mini-limit" style={{ left: at(100) }} />}
    </span>
  );
}

function StatusIcon({ kind }: { kind: Verdict['kind'] }) {
  if (kind === 'cap')
    return <TriangleAlert aria-hidden="true" className="icon-inline" size={14} />;
  if (kind === 'good')
    return <CircleCheck aria-hidden="true" className="icon-inline" size={14} />;
  return <Info aria-hidden="true" className="icon-inline" size={14} />;
}

/** The chip of a window with a projection: "Cap likely", "On track"; `foot` adds when the cap is expected ("Cap likely · Tue 8 Dec, 03:49"). */
export function StatusPill({ foot, kind, used }: { foot?: string; kind: Verdict['kind']; used: number }) {
  return (
    <span className={`status-pill status-${kind}`}>
      <StatusIcon kind={kind} />
      {foot ? `${statusLabel(kind, used)} · ${foot}` : statusLabel(kind, used)}
    </span>
  );
}

/** The weekly projection, "→ 132%", red when the cap is expected. */
export function Projection({ projected, verdict }: { projected: number; verdict: Verdict }) {
  return <span className={verdict.kind === 'cap' ? 'status-cap-text' : 'status-muted'}>{`→ ${formatPercent(projected)}`}</span>;
}

/** The warning by a number that is an estimate because its reading is old. */
export function StaleMark({ now, readAt }: { now: number; readAt: string }) {
  const tip = useTip();
  return (
    <button
      aria-label="Why this number is an estimate"
      className="info-tip"
      type="button"
      {...tip(`Last reading ${formatRelative(readAt, now)}: this % is that reading plus the usage seen in transcripts since.`)}
    >
      <TriangleAlert aria-hidden="true" className="icon-warning" size={14} />
    </button>
  );
}

/** "resets in 2 h", or with `clock` "resets 17:40"; the reset day and time on hover. */
export function SessionResets({ clock, now, resetsAt }: { clock?: boolean; now: number; resetsAt: number }) {
  const tip = useTip();
  return <span className="status-muted" {...tip(`Resets ${formatResets(resetsAt, now)}`)}>{`resets ${clock ? formatClock(resetsAt) : formatCountdown(resetsAt, now)}`}</span>;
}
