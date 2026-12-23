import type { CSSProperties } from 'react';

import type { YearCalendar } from '@/dashboard/activityData';
import type { Metric } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { clock, hourSpan, WEEKDAYS } from '@/dashboard/activityData';
import { formatDay, formatMonth, formatWeekdayDay } from '@/dashboard/format';
import { Readout } from '@/dashboard/Readout';
import { formatTime } from '@/dashboard/sessionsData';
import { formatAmount, heatStep } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/activity.css';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** The key of the four shades, under each grid; `blocked` adds the calendar's striped days. */
function HeatKey({ blocked = false }: { blocked?: boolean }) {
  return (
    <div className="activity-key">
      {blocked && (
        <span className="activity-key-blocked">
          <span aria-hidden="true" className="activity-cell activity-blocked" />
          Weekly limit
        </span>
      )}
      Less
      {[0, 1, 2, 3, 4].map(level => <span aria-hidden="true" className={`activity-cell activity-level-${level}`} key={level} />)}
      More
    </div>
  );
}

/** The 12 months to today, a column a week; narrow screens open on the latest weeks and scroll back. */
export function CalendarCard({ calendar, metric, timeZone }: { calendar: YearCalendar; metric: Metric; timeZone: string }) {
  const tip = useTip();
  const { cells, months, since, total, weeks } = calendar;
  const max = Math.max(0, ...cells.map(cell => cell?.amount ?? 0));
  // Dollars say what they are; a count of tokens needs the word.
  const amountText = (amount: number) => `${formatAmount(metric)(amount)}${metric === 'cost' ? '' : ' tokens'}`;
  const cellText = ({ amount, blockedUntil, day }: NonNullable<YearCalendar['cells'][number]>) => {
    if (blockedUntil !== undefined)
      return `Blocked by the weekly limit ${dayKey(Date.parse(blockedUntil), timeZone) === day ? `until ${formatTime(blockedUntil, timeZone)}` : 'all day'}`;
    return amount > 0 ? amountText(amount) : 'No usage';
  };
  const totalText = `${amountText(total)}${since === undefined ? '' : ` since ${formatDay(since)}`}`;
  return (
    <section className="card activity-card">
      <div className="card-head">
        <h2>Past 12 months</h2>
        <span className="card-subtitle">{totalText}</span>
      </div>
      <div aria-label={`${metric === 'cost' ? 'API $' : 'Tokens'} per day over the past 12 months: ${totalText}`} className="year" role="img" style={{ '--weeks': weeks } as CSSProperties}>
        <div aria-hidden="true" className="year-weekdays">
          {WEEKDAYS.map((weekday, i) => <span key={weekday}>{i === 0 || i === 2 || i === 4 ? weekday : ''}</span>)}
        </div>
        <div className="year-scroll">
          <div className="year-inner">
            <div className="year-grid">
              {cells.map((cell, i) => (cell
                ? <span className={`activity-cell ${cell.blockedUntil === undefined ? `activity-level-${heatStep(cell.amount, max)}` : 'activity-blocked'}`} key={cell.day} {...tip(<Readout title={formatWeekdayDay(cell.day)} value={cellText(cell)} />, { focusable: false })} />
                // eslint-disable-next-line react/no-array-index-key -- a blank is its place in the first week
                : <span key={i} />))}
            </div>
            <div aria-hidden="true" className="year-months">
              {months.map(({ column, day }) => (
                // A label in the last weeks ends with the grid rather than past it.
                <span key={day} style={column < weeks - 2 ? { gridColumn: column + 1 } : { gridColumn: `${weeks - 2} / -1`, justifySelf: 'end' }}>{formatMonth(day)}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <HeatKey blocked={cells.some(cell => cell?.blockedUntil !== undefined)} />
    </section>
  );
}

/** The average tokens or API dollars of each weekday and hour of the range. */
export function HoursCard({ busiest, grid, metric }: { busiest?: string; grid: readonly (readonly number[])[]; metric: Metric }) {
  const tip = useTip();
  const max = Math.max(0, ...grid.flat());
  const what = metric === 'cost' ? 'API $' : 'tokens';
  const hourText = (amount: number) => `${formatAmount(metric)(amount)}${metric === 'cost' ? '' : ' tokens'} on average`;
  return (
    <section className="card activity-card">
      <div className="card-head">
        <h2>When you work</h2>
        <span className="card-subtitle">{`average ${what} per hour`}</span>
      </div>
      <div aria-label={`Average ${what} per weekday and hour${busiest ? `; busiest ${busiest}` : ''}`} className="hours" role="img">
        {grid.map((row, weekday) => (
          <div className="hours-row" key={WEEKDAYS[weekday]}>
            <span className="hours-day">{WEEKDAYS[weekday]}</span>
            <div className="hours-cells">
              {HOURS.map(hour => <span className={`activity-cell activity-level-${heatStep(row[hour]!, max)}`} key={hour} {...tip(<Readout title={`${WEEKDAYS[weekday]} ${hourSpan(hour)}`} value={hourText(row[hour]!)} />, { focusable: false })} />)}
            </div>
          </div>
        ))}
        <div aria-hidden="true" className="hours-row">
          <span className="hours-day" />
          <div className="hours-axis">
            {[0, 3, 6, 9, 12, 15, 18, 21].map(hour => <span key={hour} style={{ gridColumn: `${hour + 1} / span 3` }}>{clock(hour)}</span>)}
          </div>
        </div>
      </div>
      <HeatKey />
    </section>
  );
}
