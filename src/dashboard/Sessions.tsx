import type { FocusEvent, PointerEvent } from 'react';

import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import type { RangeChoice, RangeContext } from '@/core/range';
import type { FiveHourWindow } from '@/core/sessions';
import type { Summary } from '@/dashboard/api';
import type { HistoryView, LoadedView } from '@/dashboard/history';

import { dayKey } from '@/core/aggregate';
import { addDays, includesNow, resolveRange, stepRange } from '@/core/range';
import { sessionStats } from '@/core/sessions';
import { BlockedIcon } from '@/dashboard/BlockedIcon';
import { isUniform } from '@/dashboard/costsData';
import { formatDollars, formatPercent, formatUsd } from '@/dashboard/format';
import { rangeContext, useRangeData } from '@/dashboard/history';
import { Pager } from '@/dashboard/Pager';
import { RangeFrame } from '@/dashboard/RangePicker';
import { formatSessionDay, formatSpan, formatTime, nowMark, peakText, projectsText, timelineRows, uncappedSessionOf, uncappedSessionTip } from '@/dashboard/sessionsData';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import { useNow } from '@/dashboard/useNow';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import { UNCAPPED_HINT, uncappedText } from '@/dashboard/weeksData';
import '@/dashboard/activity.css';
import '@/dashboard/costs.css';

const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

const CappedIcon = ({ size = 14 }: { size?: number }) => <TriangleAlert aria-hidden="true" className="icon-inline icon-critical" size={size} />;

/** Days a page covers; the tiles, the block chart and the list read the same days. */
const PAGE_DAYS = 7;
/** Rows per page of the session list. */
const LIST_ROWS = 10;

const DAYS_SCOPE = `in these ${PAGE_DAYS} days`;
/** A range key, so the list goes back to its first page when the days change. */
const keyOf = (view: LoadedView) => `${view.range.from}-${view.range.to}`;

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

function Tiles({ summary, windows }: { summary: Summary; windows: FiveHourWindow[] }) {
  const stats = sessionStats(windows);
  return (
    <div aria-label="Sessions summary" className="tile-grid tile-row" role="group">
      <Tile foot={DAYS_SCOPE} label="Sessions" value={stats.count} />
      <Tile
        foot={`${stats.blocked} blocked by a rate limit`}
        hint={`Sessions whose measured or estimated (~) peak reached ${summary.limitThreshold}% (set in Settings).\nBlocked: Claude Code showed a rate-limit message.`}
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
        label="Median peak"
        value={stats.medianPeak === undefined ? '–' : formatPercent(stats.medianPeak)}
      />
      <Tile
        foot="per session"
        label="Median cost"
        value={stats.medianCost === undefined ? '–' : formatDollars(stats.medianCost)}
      />
    </div>
  );
}

/** `days` is newest first; tomorrow leads it while the window in progress runs into it. */
function Timeline({ days, summary, windows }: { days: string[]; summary: Summary; windows: FiveHourWindow[] }) {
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
        {timelineRows(windows, days, timeZone).map(row => (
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
                        {window.limitHits ? <BlockedIcon size={12} /> : window.capped && <CappedIcon size={12} />}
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

/** The arrows of the "By day" card; the page's days sit between them. A missing step is a disabled arrow. */
interface Paging {
  /** Toward today. */
  onNext?: () => void;
  /** Into the past. */
  onPrevious?: () => void;
  /** "Thu 24 Sept – Wed 30 Sept". */
  text: string;
}

/** Seven days of 5-hour windows: their figures, then each window as a block on its day. */
function DayCard({ paging, summary, view }: { paging: Paging; summary: Summary; view: LoadedView }) {
  const { days, windows } = view.history.sessions;
  return (
    <section className="card sessions-card">
      <div className="card-head">
        <h2>By day</h2>
        <span className="card-head-spacer" />
        {/* The left arrow goes back in time, like the range picker's. */}
        <Pager canNext={paging.onNext !== undefined} canPrevious={paging.onPrevious !== undefined} label="Days" onNext={() => paging.onNext?.()} onPrevious={() => paging.onPrevious?.()} text={paging.text} />
      </div>
      {windows.length === 0
        ? <p className="empty">{`No 5-hour session ${DAYS_SCOPE}.`}</p>
        : (
            <>
              <Tiles summary={summary} windows={windows} />
              <Timeline days={days} summary={summary} windows={windows} />
            </>
          )}
    </section>
  );
}

function List({ summary, view }: { summary: Summary; view: LoadedView }) {
  const { planFit, timeZone } = summary;
  const { windows } = view.history.sessions;
  const tip = useTip();
  // Back at the first page when the days change.
  const { end, page, pages, setPage, start } = usePage(windows.length, LIST_ROWS, keyOf(view));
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
      {windows.length === 0
        ? <p className="empty">{`No 5-hour session ${DAYS_SCOPE}.`}</p>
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
                          <InfoTip label="About without the limit">{UNCAPPED_HINT}</InfoTip>
                        </th>
                      )}
                      {showSource && (
                        <th className="session-left" scope="col">
                          Source
                          <InfoTip label="About source">The window's start: from a reading, or estimated from transcripts.</InfoTip>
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
                                {window.peak !== undefined && <span className={`session-peak-bar${window.capped ? ' capped' : window.peakEstimated ? ' estimated' : ''}`} style={{ width: `${Math.min(window.peak, 100)}%` }} />}
                              </span>
                              {/* A fixed slot right of the bar, so the icon lines up whatever the % width. A blocked window is capped too: its icon says more. */}
                              <span className="session-peak-icon">
                                {window.limitHits
                                  ? (
                                      <span className="session-peak-blocked" {...tip(window.limitHits.map(hit => `Rate limit hit at ${formatTime(hit, timeZone)}`).join('\n'))}>
                                        <BlockedIcon />
                                      </span>
                                    )
                                  : window.capped && <CappedIcon />}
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

/** A page: `PAGE_DAYS` local days as a custom range, the latest ending today. */
type Page = Extract<RangeChoice, { kind: 'custom' }>;

/** The page one step into the past (`-1`) or toward today (`1`); undefined past the first stored message and past today. */
function stepPage(page: Page, direction: -1 | 1, ctx: RangeContext): Page | undefined {
  const next = stepRange(page, direction, ctx);
  return next?.kind === 'custom' ? next : undefined;
}

/**
 * The 5-hour sessions, seven days at a time: summary figures, a day × hour
 * timeline and the list. It asks `/api/range` for the shown days only, and
 * opens on the seven ending today, which a summary reload loads again.
 */
export function Sessions({ anonymous, summary }: { anonymous: boolean; summary: Summary }) {
  const ctx = rangeContext(summary);
  const today = dayKey(ctx.now, ctx.timeZone);
  const latest: Page = { from: addDays(today, 1 - PAGE_DAYS), kind: 'custom', to: today };
  // Undefined on the latest page, which follows today when midnight passes.
  const [stepped, setStepped] = useState<Page>();
  const page = stepped ?? latest;
  const range = resolveRange(page, ctx);
  const { error, history, loading } = useRangeData(range, anonymous, includesNow(range, ctx.now) ? summary.generatedAt : undefined);
  const previous = stepPage(page, -1, ctx);
  const next = stepPage(page, 1, ctx);
  const go = (to: Page) => setStepped(to.to === today ? undefined : to);
  const paging: Paging = {
    onNext: next && (() => go(next)),
    onPrevious: previous && (() => go(previous)),
    text: `${formatSessionDay(page.from)} – ${formatSessionDay(page.to)}`,
  };
  // The frame wants a history tab's view: this page is its range, and the arrows above do the choosing.
  const view: HistoryView = { choice: page, ctx, error, history, loading, range, onChoose: () => {} };
  return (
    <RangeFrame view={view}>
      {loaded => (
        <>
          <DayCard paging={paging} summary={summary} view={loaded} />
          <List summary={summary} view={loaded} />
        </>
      )}
    </RangeFrame>
  );
}
