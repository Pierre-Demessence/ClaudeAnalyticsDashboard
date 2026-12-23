import { ChevronRight } from 'lucide-react';

import type { Summary } from '@/dashboard/api';
import type { PickedFilters, PickedRanges } from '@/dashboard/tabs';

import { streaks } from '@/dashboard/activityData';
import { listedRows } from '@/dashboard/conversationsData';
import { formatDayCount, formatInteger, formatTokenCount } from '@/dashboard/format';
import { rangeContext } from '@/dashboard/history';
import { MiniMeter, Projection, SessionResets, StaleMark, StatusPill } from '@/dashboard/LimitStatus';
import { NO_READING, sessionMeterLabel, sessionStatus, statusNumber, weeklyMeterLabel, weeklyStatus } from '@/dashboard/limitStatusData';
import { ListRows } from '@/dashboard/ListRows';
import { tabHref } from '@/dashboard/tabs';
import { TipLines } from '@/dashboard/TipsCard';
import { weekTiles } from '@/dashboard/tokensData';
import { TrendTile } from '@/dashboard/TrendTile';
import { useNow } from '@/dashboard/useNow';
import '@/dashboard/summary.css';

const THIS_WEEK: PickedRanges = { usage: { back: 0, kind: 'preset', preset: 'week' } };

/** The weekly window in progress: its tokens, output and conversations against the week before, and the streak. */
function WeekCard({ summary, unit }: { summary: Summary; unit: PickedFilters['unit'] }) {
  const now = useNow();
  const { days, previous, range, week } = summary.usage;
  const { current, longest } = streaks(days, summary.blockedDays, { now, timeZone: summary.timeZone });
  return (
    <section className="card summary-week">
      <div className="summary-head">
        <h2>This week</h2>
        {/* The figures cover every call: the link drops the filters, so that Tokens reads the same ones. */}
        <a className="summary-link" href={tabHref('tokens', THIS_WEEK, { unit })}>
          Tokens
          <ChevronRight aria-hidden="true" size={16} />
        </a>
      </div>
      {week.totals?.length
        ? (
            <div className="tile-grid">
              {weekTiles({ ctx: rangeContext(summary), previous, range, usage: week }).map((tile) => {
                const format = tile.id === 'conversations' ? formatInteger : formatTokenCount;
                return <TrendTile change={tile.change} format={format} key={tile.id} label={tile.label} spark={tile.spark} sparkLabels={tile.sparkLabels} value={format(tile.value)} />;
              })}
              <TrendTile foot={`longest ${longest?.days ?? 0}`} label="Streak" value={formatDayCount(current?.days ?? 0)} />
            </div>
          )
        : <p className="empty">No calls this week yet.</p>}
    </section>
  );
}

/** The first of Insights' tips on This week: what to change first. No card without one. */
function LeverCard({ summary, unit }: { summary: Summary; unit: PickedFilters['unit'] }) {
  const { lever } = summary.usage;
  if (!lever)
    return null;
  return (
    <section className="card summary-lever">
      <div className="summary-head">
        <h2>This week's biggest lever</h2>
        {/* The tip covers every call: the link drops the filters, so that Insights opens on the same one. */}
        <a className="summary-link" href={tabHref('insights', THIS_WEEK, { unit })}>
          Insights
          <ChevronRight aria-hidden="true" size={16} />
        </a>
      </div>
      <div className="summary-tip">
        <TipLines tip={lever} />
      </div>
    </section>
  );
}

/** The latest conversations, each with its tokens over all its calls. */
function RecentCard({ filters, picked, summary }: { filters?: PickedFilters; picked?: PickedRanges; summary: Summary }) {
  const now = useNow();
  const { recent } = summary.usage;
  if (recent.length === 0)
    return null;
  return (
    <section className="card summary-recent">
      <div className="summary-head">
        <h2>Recent conversations</h2>
        {/* The rows are the latest of every call: the link drops the filters and the period, so that the list opens on its latest weeks. */}
        <a aria-label="All conversations" className="summary-link" href={tabHref('conversations', undefined, { unit: filters?.unit })}>
          All
          <ChevronRight aria-hidden="true" size={16} />
        </a>
      </div>
      <ListRows rows={listedRows(recent, now, id => tabHref('conversations', picked, filters, id))} />
    </section>
  );
}

/** The phone's landing page: the limits stacked in one card, the week in progress and its biggest lever, then the latest conversations. */
export function SummaryView({ filters, picked, summary }: { filters?: PickedFilters; picked?: PickedRanges; summary: Summary }) {
  const now = useNow();
  const weekly = weeklyStatus(summary.current, now);
  const session = summary.fiveHourSession && sessionStatus(summary.fiveHourSession);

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
      <WeekCard summary={summary} unit={filters?.unit} />
      <LeverCard summary={summary} unit={filters?.unit} />
      <RecentCard filters={filters} picked={picked} summary={summary} />
    </>
  );
}
