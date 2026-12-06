import type { ReactNode } from 'react';

import type { Summary } from '@/dashboard/api';

import { FIVE_HOURS_MS, STALE_WARNING_MS } from '@/core/calibration';
import { endpointResultText } from '@/dashboard/endpoint';
import { formatRelative } from '@/dashboard/format';
import { LimitCard, LimitHead } from '@/dashboard/LimitCard';
import { PacingChart } from '@/dashboard/PacingChart';
import { ThisWeekCard } from '@/dashboard/ThisWeekCard';
import { useNow } from '@/dashboard/useNow';
import '@/dashboard/overview.css';
import { VerdictBox } from '@/dashboard/VerdictBox';

function EmptyCard({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="card limit-card">
      <LimitHead title={title} />
      {children}
    </section>
  );
}

const CALIBRATION_LINK = <a href="#/calibration">Calibration</a>;

/** Why the weekly number is an estimate, when that matters: no reading this week, or a stale one. */
function weeklyWarning(summary: Summary, now: number): ReactNode {
  const current = summary.current!;
  const result = summary.status.endpointResult;
  const endpoint = summary.endpointEnabled && result && result !== 'ok' ? ` The usage endpoint fails (${endpointResultText(result)}).` : '';
  if (current.withoutReading) {
    if (current.estimatedNow === undefined)
      return undefined;
    return (
      <>
        <strong>No reading this week yet.</strong>
        {`${endpoint} This % is estimated from the usage seen in transcripts since the week started. See `}
        {CALIBRATION_LINK}
        .
      </>
    );
  }
  if (now - Date.parse(current.readAt) <= STALE_WARNING_MS)
    return undefined;
  return (
    <>
      <strong>{`Last reading ${formatRelative(current.readAt, now)}.`}</strong>
      {`${endpoint} ${current.estimatedNow === undefined
        ? 'Usage since then is not counted yet.'
        : 'This % is the last reading plus the usage seen in transcripts since, so it is an estimate.'} See `}
      {CALIBRATION_LINK}
      .
    </>
  );
}

export function Overview({ phone, summary }: { phone?: boolean; summary: Summary }) {
  const now = useNow();
  const current = summary.current;
  const fiveHour = summary.fiveHourSession;
  const thisWeek = summary.weekHistory.weeks.find(week => week.inProgress);
  // A manual reading has no reset time: it counts for 5 hours from when it was taken.
  const fiveHourResetsAt = fiveHour && (fiveHour.resetsAt ? Date.parse(fiveHour.resetsAt) : Date.parse(fiveHour.readAt) + FIVE_HOURS_MS);

  return (
    <>
      <div className="overview-limits">
        {current
          ? (
              <LimitCard
                activeLeftByFamily={current.activeLeftByFamily}
                activeLeftMs={current.activeLeftMs}
                currentFamily={summary.currentFamily}
                estimated={current.estimatedNow !== undefined}
                forecast={current.forecast}
                modelCaps={current.modelCaps?.caps}
                now={now}
                phone={phone}
                resetsAt={current.resetsAt}
                roomPerDay={current.pacing.roomPerDay}
                title="Weekly limit"
                used={current.estimatedNow ?? current.weekly}
                usedPerDay={current.pacing.usedPerDay}
                warning={weeklyWarning(summary, now)}
                window="week"
              />
            )
          : (
              <EmptyCard title="Weekly limit">
                <VerdictBox
                  detail={(
                    <>
                      {summary.endpointEnabled
                        ? 'The first projection comes after a few readings: the collector takes one every 15 minutes once the hook is installed, or you can add one in'
                        : 'The first projection comes after a few readings: turn on the usage endpoint in Settings, or add readings by hand in'}
                      {' '}
                      {CALIBRATION_LINK}
                      .
                    </>
                  )}
                  kind="info"
                  title="Not enough history yet."
                />
              </EmptyCard>
            )}
        {fiveHour
          ? (
              <LimitCard
                activeLeftByFamily={fiveHour.activeLeftByFamily}
                activeLeftMs={fiveHour.activeLeftMs}
                currentFamily={summary.currentFamily}
                estimated={fiveHour.estimatedNow !== undefined}
                forecast={fiveHour.forecast}
                now={now}
                phone={phone}
                resetsAt={fiveHourResetsAt!}
                title="5-hour session"
                used={fiveHour.estimatedNow ?? fiveHour.percent}
                window="fiveHour"
              />
            )
          : (
              <EmptyCard title="5-hour session">
                {summary.noFiveHourLimit
                  ? <VerdictBox detail="Only the weekly limit applies to your Ultra plan." kind="info" title="No 5-hour limit on this account." />
                  : <VerdictBox detail="A new 5-hour window starts with your next message." kind="info" title="No session in progress." />}
              </EmptyCard>
            )}
        <ThisWeekCard activeMs={current?.activeMs} row={thisWeek} />
      </div>
      {current && <PacingChart forecast={current.forecast} now={now} pacing={current.pacing} usedNow={current.estimatedNow ?? current.weekly} />}
    </>
  );
}
