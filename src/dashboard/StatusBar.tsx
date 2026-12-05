import { CircleCheck, Info, TriangleAlert } from 'lucide-react';

import type { CurrentWeek, FiveHourSession } from '@/core/summary';
import type { Summary } from '@/dashboard/api';

import { FIVE_HOURS_MS } from '@/core/calibration';
import { formatPercent, formatRelative, formatResets } from '@/dashboard/format';
import { LastReading, RefreshButton } from '@/dashboard/Refresh';
import { useNow } from '@/dashboard/useNow';
import { useTip } from '@/dashboard/useTip';
import { limitVerdict, roomAdvice, STALE_WARNING_MS, statusLabel } from '@/dashboard/verdict';

interface MiniMeterProps {
  label: string;
  /** Projected % at the reset; drawn past the used part. */
  projected?: number;
  used: number;
}

/** A small bar: the used part, the projection hatched, the part past 100% in red hatching, and the limit as a line. */
function MiniMeter({ label, projected, used }: MiniMeterProps) {
  const end = Math.max(100, projected ?? 0, used);
  const scale = end * 1.06;
  const at = (value: number) => `${Math.round(value / scale * 1000) / 10}%`;
  const projectedUpTo = Math.min(projected ?? 0, 100);
  const over = Math.max(0, (projected ?? 0) - 100, used - 100);
  return (
    <span aria-label={label} className="mini-meter" role="img">
      <span className="mini-used" style={{ width: at(Math.min(used, 100)) }} />
      {projected !== undefined && projectedUpTo > used && (
        <span className="mini-projected" style={{ left: at(used), width: `${Math.round((projectedUpTo - used) / scale * 1000) / 10}%` }} />
      )}
      {over > 0 && <span className="mini-over" style={{ left: at(100), width: `${Math.round(over / scale * 1000) / 10}%` }} />}
      <span className="mini-limit" style={{ left: at(100) }} />
    </span>
  );
}

function StatusIcon({ kind }: { kind: 'cap' | 'good' | 'info' | 'tight' }) {
  if (kind === 'cap')
    return <TriangleAlert aria-hidden="true" className="icon-inline" size={14} />;
  if (kind === 'good')
    return <CircleCheck aria-hidden="true" className="icon-inline" size={14} />;
  return <Info aria-hidden="true" className="icon-inline" size={14} />;
}

function StaleMark({ now, readAt }: { now: number; readAt: string }) {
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

function WeeklyPart({ current, now }: { current?: CurrentWeek; now: number }) {
  if (!current || (current.withoutReading && current.estimatedNow === undefined)) {
    return (
      <span className="status-group">
        <span className="status-label">Weekly</span>
        <span className="status-muted">No reading yet</span>
      </span>
    );
  }
  const used = current.estimatedNow ?? current.weekly;
  const stale = !current.withoutReading && now - Date.parse(current.readAt) > STALE_WARNING_MS;
  const estimated = current.estimatedNow !== undefined;
  const { forecast } = current;
  const verdict = limitVerdict({ forecast, now, resetsAt: current.resetsAt, roomPerDay: current.pacing.roomPerDay, used, usedPerDay: current.pacing.usedPerDay, window: 'week' });
  const capText = verdict.kind === 'cap' && used < 100 && forecast?.capAt !== undefined ? ` · ${formatResets(forecast.capAt, now)}` : '';
  const advice = verdict.kind === 'cap' && used < 100 ? roomAdvice(current.pacing.roomPerDay) : undefined;
  return (
    <>
      <span className="status-group">
        <span className="status-label">Weekly</span>
        <MiniMeter label={`Weekly limit ${formatPercent(used)} used${forecast ? `, projected ${formatPercent(forecast.median)}` : ''}`} projected={forecast?.median} used={used} />
        <span className="status-number">{`${estimated || stale ? '≈ ' : ''}${formatPercent(used)}`}</span>
        {stale && <StaleMark now={now} readAt={current.readAt} />}
        {forecast && <span className="status-muted">{`→ ${formatPercent(forecast.median)}`}</span>}
      </span>
      {forecast && (
        <span className={`status-pill status-${verdict.kind}`}>
          <StatusIcon kind={verdict.kind} />
          {`${statusLabel(verdict.kind, used)}${capText}`}
        </span>
      )}
      {advice && <span className="status-advice">{advice}</span>}
    </>
  );
}

function SessionPart({ fiveHour, now }: { fiveHour: FiveHourSession; now: number }) {
  // A manual reading has no reset time: it counts for 5 hours from when it was taken.
  const resetsAt = fiveHour.resetsAt ? Date.parse(fiveHour.resetsAt) : Date.parse(fiveHour.readAt) + FIVE_HOURS_MS;
  const used = fiveHour.estimatedNow ?? fiveHour.percent;
  return (
    <>
      <span aria-hidden="true" className="status-divider" />
      <span className="status-group">
        <span className="status-label">5-hour</span>
        <MiniMeter label={`5-hour session ${formatPercent(used)} used`} used={used} />
        <span className="status-number">{`${fiveHour.estimatedNow !== undefined ? '≈ ' : ''}${formatPercent(used)}`}</span>
        <span className="status-muted">{`resets ${formatResets(resetsAt, now)}`}</span>
      </span>
    </>
  );
}

interface Props {
  busy: boolean;
  summary: Summary;
  onRefresh: () => void;
}

/** The limits at a glance, above every tab but Overview: the weekly and 5-hour use, the last reading and Refresh. */
export function StatusBar({ busy, onRefresh, summary }: Props) {
  const now = useNow();
  return (
    <div className="status-bar">
      <div className="status-inner">
        <WeeklyPart current={summary.current} now={now} />
        {summary.fiveHourSession && <SessionPart fiveHour={summary.fiveHourSession} now={now} />}
        <span className="status-end">
          <LastReading summary={summary} />
          <RefreshButton busy={busy} endpointEnabled={summary.endpointEnabled} onRefresh={onRefresh} />
        </span>
      </div>
    </div>
  );
}
