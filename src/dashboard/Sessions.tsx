import type { FocusEvent, PointerEvent } from 'react';

import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import type { FiveHourWindow } from '@/core/sessions';
import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';

import { dayKey } from '@/core/aggregate';
import { sessionStats } from '@/core/sessions';
import { BlockedIcon } from '@/dashboard/BlockedIcon';
import { isUniform } from '@/dashboard/costsData';
import { formatDollars, formatPercent, formatUsd } from '@/dashboard/format';
import { defaultView } from '@/dashboard/history';
import { Pager } from '@/dashboard/Pager';
import { formatSessionDay, formatSpan, formatTime, nowMark, peakText, projectsText, timelineRows, uncappedSessionOf, uncappedSessionTip, windowsOnDays } from '@/dashboard/sessionsData';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import { useNow } from '@/dashboard/useNow';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import { uncappedText } from '@/dashboard/weeksData';
import '@/dashboard/activity.css';
import '@/dashboard/costs.css';

const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

const CappedIcon = ({ size = 14 }: { size?: number }) => <TriangleAlert aria-hidden="true" className="icon-inline icon-critical" size={size} />;

/** Days shown at a time on the block chart; the tiles and the list read the same days. */
const CHART_DAYS = 7;
/** Rows per page of the session list. */
const LIST_ROWS = 10;

/** "in the last 7 days" or "in this range". */
const scopeOf = (view: HistoryView) => (view.range ? 'in this range' : 'in the last 7 days');
/** "in these 7 days", "on this day" for a page of one. */
const daysScope = (count: number) => (count === 1 ? 'on this day' : `in these ${count} days`);
/** A range key, so a page resets to the first when another range is picked. */
const keyOf = (view: HistoryView) => (view.range ? `${view.range.from}-${view.range.to}` : 'default');

const SOURCE_TEXT: Record<FiveHourWindow['source'], string> = { estimated: 'estimated', reading: 'reading' };

/** "Thu 1 Oct · 10:12–15:12". */
function windowText(window: FiveHourWindow, timeZone: string) {
  return `${formatSessionDay(dayKey(Date.parse(window.start), timeZone))} · ${formatSpan(window, timeZone)}`;
}

/** The block already shows the peak and, by its border, the source. */
function windowTip(window: FiveHourWindow, timeZone: string): string {
  const hits = window.limitHits?.map(hit => `\nRate limit hit at ${formatTime(hit, timeZone)}`).join('') ?? '';
  return `${windowText(window, timeZone)}${window.inProgress ? ' (in progress)' : ''} · ${formatUsd(window.cost)}\n${window.messages} messages${hits}`;
}

/** The days on the chart's page, and what the tiles and the list read: the windows touching them. */
interface Shown {
  /** The days counted on the page, tomorrow left out. */
  count: number;
  /** The page's days, newest first; tomorrow leads on the first page while the window in progress runs into it. */
  days: string[];
  page: number;
  pages: number;
  setPage: (page: number) => void;
  /** "Thu 24 Sept – Wed 30 Sept". */
  span: string;
  windows: FiveHourWindow[];
}

function useShown(summary: Summary, view: HistoryView): Shown {
  const { days, windows } = view.history.sessions;
  // Tomorrow's row, while the window in progress runs into it, stays on the first page without using one of its days.
  const leading = days[0] !== undefined && days[0] > dayKey(view.ctx.now, summary.timeZone) ? 1 : 0;
  const { end, page, pages, setPage, start } = usePage(days.length - leading, CHART_DAYS, keyOf(view));
  const shown = [...page === 0 ? days.slice(0, leading) : [], ...days.slice(leading + start, leading + end)];
  return {
    count: end - start,
    days: shown,
    page,
    pages,
    setPage,
    span: days.length > leading ? `${formatSessionDay(days[leading + end - 1]!)} – ${formatSessionDay(days[leading + start]!)}` : '',
    windows: windowsOnDays(windows, shown, summary.timeZone),
  };
}

function Tiles({ shown, summary }: { shown: Shown; summary: Summary }) {
  const stats = sessionStats(shown.windows);
  return (
    <div aria-label="Sessions summary" className="tile-grid tile-row" role="group">
      <Tile foot={daysScope(shown.count)} label="Sessions" value={stats.count} />
      <Tile
        foot={`${stats.blocked} blocked by a rate limit`}
        hint={`Windows where a reading reached ${summary.limitThreshold}% (change it in Settings). Blocked windows are those in which Claude Code printed a rate-limit message, read from the transcripts: a limit actually hit.`}
        label="Hit the limit"
        tone={stats.capped > 0 ? 'cap' : undefined}
        value={(
          <>
            {stats.capped > 0 && <CappedIcon size={20} />}
            {stats.capped}
          </>
        )}
      />
      <Tile
        foot="of the 5-hour limit"
        hint={stats.medianPeak === undefined
          ? `No finished window with a 5-hour reading ${daysScope(shown.count)}.`
          : 'Median of the highest 5-hour % read in each finished window with readings.'}
        label="Median peak"
        value={stats.medianPeak === undefined ? '–' : formatPercent(stats.medianPeak)}
      />
      <Tile
        foot="per session"
        hint="Median API-equivalent cost of the finished windows with Claude Code messages."
        label="Median cost"
        value={stats.medianCost === undefined ? '–' : formatDollars(stats.medianCost)}
      />
    </div>
  );
}

function Timeline({ shown, summary }: { shown: Shown; summary: Summary }) {
  const { limitThreshold, timeZone } = summary;
  const tip = useTip();
  // The hovered or focused window's start; its block(s) stay lit while the rest dim.
  const [active, setActive] = useState<string>();
  // From the browser clock, so the mark moves between data reloads.
  const now = useNow();
  const mark = nowMark(now, timeZone);
  const nowText = `Now ${formatTime(now, timeZone)}`;
  return (
    <>
      <div className="session-timeline">
        <span />
        <div aria-hidden="true" className="session-hours">
          {HOURS.map(h => <span key={h}>{`${String(h).padStart(2, '0')}:00`}</span>)}
        </div>
        {timelineRows(shown.windows, shown.days, timeZone).map(row => (
          <div className="session-row" key={row.day}>
            <span className={`session-day${row.day === mark.day ? ' today' : ''}`}>
              {formatSessionDay(row.day)}
              {row.day >= mark.day && <span className="session-day-relative">{row.day === mark.day ? 'today' : 'tomorrow'}</span>}
            </span>
            <div className="session-track">
              {row.day === mark.day && <span aria-label={nowText} className="session-now-mark" role="img" style={{ left: `${mark.left}%` }} {...tip(nowText)} />}
              {row.parts.map(({ continuesLeft, continuesRight, fillWidth, hasLabel, left, width, window }) => {
                const tipProps = tip(windowTip(window, timeZone));
                const dimmed = active !== undefined && active !== window.start;
                return (
                  <div
                    className={`session-block ${window.source}${window.capped ? ' capped' : ''}${continuesLeft ? ' cut-left' : ''}${continuesRight ? ' cut-right' : ''}${dimmed ? ' dimmed' : ''}`}
                    key={window.start}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    {...tipProps}
                    onBlur={(e: FocusEvent<Element>) => {
                      tipProps.onBlur(e);
                      setActive(undefined);
                    }}
                    onFocus={(e: FocusEvent<Element>) => {
                      tipProps.onFocus(e);
                      setActive(window.start);
                    }}
                    onPointerEnter={(e: PointerEvent<Element>) => {
                      tipProps.onPointerEnter(e);
                      if (e.pointerType === 'mouse')
                        setActive(window.start);
                    }}
                    onPointerLeave={(e: PointerEvent<Element>) => {
                      tipProps.onPointerLeave(e);
                      if (e.pointerType === 'mouse')
                        setActive(undefined);
                    }}
                  >
                    {fillWidth !== undefined && <span className={`session-fill${window.capped ? ' capped' : ''}`} style={{ width: `${fillWidth}%` }} />}
                    {hasLabel && (
                      <span className="session-label">
                        {window.capped && <CappedIcon size={12} />}
                        {window.limitHits && <BlockedIcon size={12} />}
                        {peakText(window)}
                        {window.inProgress && <span className="wk-now">now</span>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <ul className="legend session-legend">
        <li>
          <span className="legend-session reading" />
          from a reading
        </li>
        <li>
          <span className="legend-session estimated" />
          estimated from transcript times
        </li>
        <li>
          <span className="legend-session capped" />
          <CappedIcon />
          {`peak ≥ ${limitThreshold}%`}
        </li>
        <li>
          <BlockedIcon />
          blocked by a rate limit
        </li>
      </ul>
    </>
  );
}

/** Seven days of 5-hour windows: their figures, then each window as a block on its day. */
function FiveHourCard({ shown, summary, view }: { shown: Shown; summary: Summary; view: HistoryView }) {
  return (
    <section className="card sessions-card">
      <div className="card-head">
        <h2>5-hour sessions</h2>
        <span className="card-head-spacer" />
        {shown.pages > 1 && (
          // Page 1 holds the newest days: the left button goes back in time, like the range picker's.
          <Pager
            canNext={shown.page > 0}
            canPrevious={shown.page < shown.pages - 1}
            label="Chart days"
            onNext={() => shown.setPage(shown.page - 1)}
            onPrevious={() => shown.setPage(shown.page + 1)}
            text={shown.span}
          />
        )}
      </div>
      {view.history.sessions.windows.length === 0
        ? <p className="empty">{`No 5-hour session ${scopeOf(view)}.`}</p>
        : (
            <>
              <Tiles shown={shown} summary={summary} />
              <Timeline shown={shown} summary={summary} />
            </>
          )}
    </section>
  );
}

function List({ shown, summary, view }: { shown: Shown; summary: Summary; view: HistoryView }) {
  const { planFit, timeZone } = summary;
  const { windows } = shown;
  const tip = useTip();
  // Back at the first page when the chart moves to other days.
  const { end, page, pages, setPage, start } = usePage(windows.length, LIST_ROWS, `${keyOf(view)}|${shown.page}`);
  const uncappeds = windows.map(window => uncappedSessionOf(planFit, window));
  const uncappedTexts = uncappeds.map(uncapped => (uncapped ? uncappedText(uncapped.demand) : ''));
  // Empty on every row, a single one included; the same estimate on every row goes too.
  const showUncapped = uncappedTexts.some(text => text !== '') && !isUniform(uncappedTexts);
  const showSource = !isUniform(windows.map(window => window.source));
  return (
    <section className="card cost-card">
      <div className="card-head">
        <h2>Session list</h2>
        <span className="card-subtitle">{windows.length === 1 ? '1 session' : `${windows.length} sessions`}</span>
      </div>
      {view.history.sessions.windows.length === 0
        ? <p className="empty">{`No 5-hour session ${scopeOf(view)}.`}</p>
        : windows.length === 0
          ? <p className="empty">{`No 5-hour session ${daysScope(shown.count)}.`}</p>
          : (
              <>
                <div className="cost-scroll">
                  <table className="cost-table session-table">
                    <thead>
                      <tr>
                        <th scope="col">Window</th>
                        <th className="session-left" scope="col">Projects</th>
                        <th scope="col">Messages</th>
                        <th scope="col">
                          Cost
                          <InfoTip label="About cost">API-equivalent cost of the window's Claude Code messages.</InfoTip>
                        </th>
                        <th className="session-left" scope="col">
                          Peak
                          <InfoTip label="About peak">
                            {'Highest 5-hour % read during the window.\n~ marks an estimate from the 5-hour calibration.\n'}
                            <CappedIcon size={13} />
                            {` peak ≥ ${summary.limitThreshold}%\n`}
                            <BlockedIcon size={13} />
                            {' blocked by a rate limit: hover the icon for the time'}
                          </InfoTip>
                        </th>
                        {showUncapped && (
                          <th scope="col">
                            Without the limit
                            <InfoTip label="About without the limit">The peak % plus the time the limit hid, filled at the session's own pace, slowed the way your busiest sessions slow down. On the plan of the session like its peak.</InfoTip>
                          </th>
                        )}
                        {showSource && (
                          <th className="session-left" scope="col">
                            Source
                            <InfoTip label="About source">Whether the window's start comes from a reading or is estimated from transcript times.</InfoTip>
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {windows.slice(start, end).map((window, index) => {
                        const uncapped = uncappeds[start + index];
                        return (
                          <tr key={window.start}>
                            <th scope="row">
                              <span className="cost-name">
                                {windowText(window, timeZone)}
                                {window.inProgress && <span className="session-now">in progress</span>}
                              </span>
                            </th>
                            <td className="cost-meta session-projects" {...(window.projects.length > 0 ? tip(window.projects.map(p => p.path).join('\n')) : {})}>{projectsText(window)}</td>
                            <td className="cost-meta cost-messages" data-unit={window.messages === 1 ? 'message' : 'messages'}>{window.messages}</td>
                            <td className="cost-cost">{formatUsd(window.cost)}</td>
                            <td className="cost-meta session-peak-cell">
                              <div className="session-peak">
                                <span className="session-peak-text">{peakText(window)}</span>
                                <span className="session-peak-track">
                                  {window.peak !== undefined && <span className={`session-peak-bar${window.capped ? ' capped' : ''}${window.peakEstimated ? ' estimated' : ''}`} style={{ width: `${Math.min(window.peak, 100)}%` }} />}
                                </span>
                                {/* Fixed slots right of the bar, so the icons line up whatever the % width. */}
                                <span className="session-peak-icon">{window.capped && <CappedIcon />}</span>
                                <span className="session-peak-icon">
                                  {window.limitHits && (
                                    <span className="session-peak-blocked" {...tip(window.limitHits.map(hit => `Rate limit hit at ${formatTime(hit, timeZone)}`).join('\n'))}>
                                      <BlockedIcon />
                                    </span>
                                  )}
                                </span>
                              </div>
                            </td>
                            {showUncapped && <td className="cost-meta session-uncapped" {...(uncapped ? tip(uncappedSessionTip(window, uncapped, planFit.plan, timeZone)) : {})}>{uncappedTexts[start + index]}</td>}
                            {showSource && <td className="cost-meta session-source">{SOURCE_TEXT[window.source]}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {pages > 1 && (
                  <div className="card-foot">
                    <span>{`Page ${page + 1} of ${pages}`}</span>
                    <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Session list pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
                  </div>
                )}
              </>
            )}
    </section>
  );
}

/** Past 5-hour windows, seven days at a time: summary figures, a day × hour timeline and the list; the Activity tab's frame holds the range. */
export function Sessions({ summary, view = defaultView(summary) }: { summary: Summary; view?: HistoryView }) {
  const shown = useShown(summary, view);
  return (
    <>
      <FiveHourCard shown={shown} summary={summary} view={view} />
      <List shown={shown} summary={summary} view={view} />
    </>
  );
}
