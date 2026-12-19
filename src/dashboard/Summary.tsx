import { ChevronRight } from 'lucide-react';

import type { Summary } from '@/dashboard/api';

import { MiniMeter, Projection, SessionResets, StaleMark, StatusPill } from '@/dashboard/LimitStatus';
import { NO_READING, sessionMeterLabel, sessionStatus, statusNumber, weeklyMeterLabel, weeklyStatus } from '@/dashboard/limitStatusData';
import { ThisWeekCard } from '@/dashboard/ThisWeekCard';
import { useNow } from '@/dashboard/useNow';
import '@/dashboard/summary.css';

/** The phone's landing page: the limits stacked in one card, then the week in progress. */
export function SummaryView({ summary }: { summary: Summary }) {
  const now = useNow();
  const weekly = weeklyStatus(summary.current, now);
  const session = summary.fiveHourSession && sessionStatus(summary.fiveHourSession);
  const thisWeek = summary.weekHistory.weeks.find(week => week.inProgress);

  return (
    <>
      <section className="card summary-limits">
        <div className="summary-head">
          <h2>Limits</h2>
          <a className="summary-link" href="#/overview">
            Overview
            <ChevronRight aria-hidden="true" size={16} />
          </a>
        </div>
        <div className="summary-row">
          <div className="summary-line">
            <span className="status-label">Weekly</span>
            {weekly
              ? (
                  <span className="summary-figure">
                    <span className="summary-number">{statusNumber(weekly.used, weekly.approximate)}</span>
                    {weekly.stale && <StaleMark now={now} readAt={weekly.readAt} />}
                    {weekly.projected !== undefined && <Projection projected={weekly.projected} verdict={weekly.verdict} />}
                  </span>
                )
              : <span className="status-muted">{NO_READING}</span>}
          </div>
          {weekly && <MiniMeter block label={weeklyMeterLabel(weekly)} projected={weekly.projected} used={weekly.used} />}
          {weekly?.projected !== undefined && <StatusPill foot={weekly.capFoot} kind={weekly.verdict.kind} used={weekly.used} />}
        </div>
        {session && (
          <div className="summary-row">
            <div className="summary-line">
              <span className="status-label">5-hour</span>
              <span className="summary-figure">
                <span className="summary-number">{statusNumber(session.used, session.approximate)}</span>
                <SessionResets clock now={now} resetsAt={session.resetsAt} />
              </span>
            </div>
            <MiniMeter block label={sessionMeterLabel(session)} noLimitLine used={session.used} />
          </div>
        )}
      </section>
      <ThisWeekCard activeMs={summary.current?.activeMs} row={thisWeek} />
    </>
  );
}
