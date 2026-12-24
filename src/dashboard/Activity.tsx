import type { Streak } from '@/core/streaks';
import type { ActivityStats } from '@/dashboard/activityData';
import type { HistoryView, LoadedView } from '@/dashboard/history';
import type { Metric } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { CalendarCard, HoursCard } from '@/dashboard/ActivityCards';
import { activityStats, hourGrid, hourSpan, yearCalendar } from '@/dashboard/activityData';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { clearFilters } from '@/dashboard/filtersData';
import { formatDay, formatDayCount, formatWeekdayDay } from '@/dashboard/format';
import { RangeFrame } from '@/dashboard/RangePicker';
import { TrendTile } from '@/dashboard/TrendTile';
import { formatAmount, metricOf } from '@/dashboard/usageData';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import '@/dashboard/activity.css';

/** Monday first, in full: "on Tuesdays". */
const WEEKDAY_PLURALS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];

/** "28 Sept – 20 Oct"; a year other than today's is named, once when both ends share it. */
function streakDates({ from, to }: Streak, today: string): string {
  const year = (day: string) => (day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`);
  const end = `${formatDay(to)}${year(to)}`;
  if (from === to)
    return end;
  return `${formatDay(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : year(from)} – ${end}`;
}

/** The days worked, the streaks and the busiest day and hour. */
function ActivityTiles({ metric, stats, today }: { metric: Metric; stats: ActivityStats; today: string }) {
  const { activeDays, busiestDay, busiestHour, current, longest, rangeDays } = stats;
  const tiles = [
    { foot: `of ${rangeDays}`, label: 'Active days', value: String(activeDays) },
    { foot: current && `since ${formatWeekdayDay(current.from)}`, label: 'Current streak', value: formatDayCount(current?.days ?? 0) },
    { foot: longest && streakDates(longest, today), label: 'Longest streak', value: formatDayCount(longest?.days ?? 0) },
    { foot: busiestDay && formatWeekdayDay(busiestDay.day), label: 'Busiest day', value: busiestDay ? formatAmount(metric)(busiestDay.amount) : '—' },
    { foot: busiestHour && `on ${WEEKDAY_PLURALS[busiestHour.weekday]}`, label: 'Busiest hour', value: busiestHour ? hourSpan(busiestHour.hour) : '—' },
  ];
  return (
    <section aria-label="Activity totals" className="trend-row">
      <div className="trend-grid five-tiles">
        {tiles.map(tile => <TrendTile className="card" foot={tile.foot ?? ''} key={tile.label} label={tile.label} value={tile.value} />)}
      </div>
    </section>
  );
}

function ActivityContent({ view }: { view: LoadedView }) {
  const { blockedDays, range, usage } = view.history;
  const metric = metricOf(view.filters?.unit);
  const days = usage.days ?? [];
  const grid = hourGrid(usage.hours ?? [], range, view.ctx, metric);
  const stats = activityStats(days, grid, range, view.ctx, metric, blockedDays);
  const { busiestHour } = stats;
  return (
    <>
      <ActivityTiles metric={metric} stats={stats} today={dayKey(view.ctx.now, view.ctx.timeZone)} />
      <CardGrid>
        <Cell span={12}>
          <CalendarCard calendar={yearCalendar(days, view.ctx, metric, blockedDays)} metric={metric} timeZone={view.ctx.timeZone} />
        </Cell>
        <Cell span={12}>
          <HoursCard busiest={busiestHour && `${WEEKDAY_PLURALS[busiestHour.weekday]} ${hourSpan(busiestHour.hour)}`} grid={grid} metric={metric} />
        </Cell>
      </CardGrid>
    </>
  );
}

/** When the usage happens: the streaks and records, the past year by day, and the range by weekday and hour. */
export function Activity({ view }: { view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown, usage } = loaded.history;
        if (breakdown.total.messages === 0)
          return <UsageEmpty />;
        // The period has usage and its hours none of it: the filters leave nothing.
        if (usage.hours?.length === 0)
          return <UsageEmpty onClear={() => clearFilters(loaded)} />;
        return <ActivityContent view={loaded} />;
      }}
    </RangeFrame>
  );
}
