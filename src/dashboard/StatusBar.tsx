import type { CurrentWeek, FiveHourSession } from '@/core/summary';
import type { Summary } from '@/dashboard/api';

import { MiniMeter, Projection, SessionResets, StaleMark, StatusPill } from '@/dashboard/LimitStatus';
import { NO_READING, sessionMeterLabel, sessionStatus, statusNumber, weeklyMeterLabel, weeklyStatus } from '@/dashboard/limitStatusData';
import { LastReading, RefreshButton } from '@/dashboard/Refresh';
import { useNow } from '@/dashboard/useNow';

function WeeklyPart({ current, now }: { current?: CurrentWeek; now: number }) {
  const status = weeklyStatus(current, now);
  if (!status) {
    return (
      <span className="status-group">
        <span className="status-label">Weekly</span>
        <span className="status-muted">{NO_READING}</span>
      </span>
    );
  }
  const { approximate, projected, readAt, stale, used, verdict } = status;
  return (
    <span className="status-group">
      <span className="status-label">Weekly</span>
      <MiniMeter label={weeklyMeterLabel(status)} projected={projected} used={used} />
      <span className="status-number">{statusNumber(used, approximate)}</span>
      {stale && <StaleMark now={now} readAt={readAt} />}
      {projected !== undefined && <Projection projected={projected} verdict={verdict} />}
      {projected !== undefined && <StatusPill kind={verdict.kind} used={used} />}
    </span>
  );
}

function SessionPart({ fiveHour, now }: { fiveHour: FiveHourSession; now: number }) {
  const status = sessionStatus(fiveHour);
  return (
    <>
      <span aria-hidden="true" className="status-divider" />
      <span className="status-group">
        <span className="status-label">5-hour</span>
        <MiniMeter label={sessionMeterLabel(status)} used={status.used} />
        <span className="status-number">{statusNumber(status.used, status.approximate)}</span>
        <SessionResets now={now} resetsAt={status.resetsAt} />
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
