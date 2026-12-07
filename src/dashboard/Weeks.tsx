import type { ReactNode } from 'react';

import { ArrowRightLeft, Clock, RotateCcw, TriangleAlert } from 'lucide-react';
import { Fragment } from 'react';

import type { PlanFitInput } from '@/core/planFit';
import type { WeekRow } from '@/core/weekHistory';
import type { Summary } from '@/dashboard/api';
import type { HistoryView, LoadedView } from '@/dashboard/history';

import { dayKey } from '@/core/aggregate';
import { PLAN_LABELS } from '@/core/plans';
import { BlockedIcon } from '@/dashboard/BlockedIcon';
import { isUniform } from '@/dashboard/costsData';
import { formatDollars, formatPercent, formatUsd } from '@/dashboard/format';
import { Pager } from '@/dashboard/Pager';
import { RangeFrame } from '@/dashboard/RangePicker';
import { formatSessionDay } from '@/dashboard/sessionsData';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import { usePage } from '@/dashboard/usePage';
import { useTip } from '@/dashboard/useTip';
import { useWidth } from '@/dashboard/useWidth';
import { barDate, CHART_TOP, DATE_WIDTH, dayHeaders, formatWeekRange, heatBounds, heatLegend, heatLevel, labelStep, partLabels, partLayout, partText, partTip, partUncapped, PEAK_TICKS, percentText, projectsText, resetText, restartLines, restartText, restartTip, sessionsCounts, sessionsFlag, UNCAPPED_HINT, uncappedMedian, uncappedOf, uncappedText, uncappedTip, unusedText, unusedTotalText, VALUE_WIDTH, weeksSpan } from '@/dashboard/weeksData';
import '@/dashboard/costs.css';
import '@/dashboard/weeks.css';

const HitIcon = ({ size = 14 }: { size?: number }) => <TriangleAlert aria-hidden="true" className="icon-inline icon-critical" size={size} />;

const PlanChangeIcon = ({ size = 14 }: { size?: number }) => <ArrowRightLeft aria-hidden="true" className="icon-inline" size={size} />;

const ProgressIcon = ({ size = 14 }: { size?: number }) => <Clock aria-hidden="true" className="icon-inline" size={size} />;

const ResetIcon = ({ size = 14 }: { size?: number }) => <RotateCcw aria-hidden="true" className="icon-inline" size={size} />;

/** A week whose usage restarted: a plan change, or a reset without one. */
const isRestarted = (week: WeekRow) => week.planChange || week.parts;
const isReset = (week: WeekRow) => !week.planChange && week.parts;

/** Some week of the whole range has an unused value: the tile and the column show. */
const hasUnused = (weeks: readonly WeekRow[]) => weeks.some(week => week.unusedValue !== undefined);

/** Rows per page of the week list. */
const LIST_ROWS = 12;

/** The tooltip of an unused value left in a week that hit the limit, which the limit did not stop. */
const NEAR_LIMIT_TIP = 'Left below 100% in a week that hit the limit.';

/** What the sessions pill counts, in words: the sessions at the threshold, then how many of them a rate limit blocked. */
function sessionsTip(week: WeekRow, threshold: number): string {
  const { blocked, hit } = sessionsCounts(week);
  return [
    hit > 0 && `${hit} ${hit === 1 ? 'session' : 'sessions'} at ${threshold}% or more`,
    blocked > 0 && `${blocked} ${hit > 0 ? 'of them ' : ''}blocked by a rate limit`,
  ].filter(Boolean).join('\n');
}

/**
 * For a restarted week that hit the limit, the plan whose limit a part reached: the list shows each part's peak but
 * not its plan. Absent for any other week.
 */
function hitPlanTip(week: WeekRow): string | undefined {
  const { parts } = week;
  const index = week.hit && parts ? parts.findIndex(part => part.hit) : -1;
  const part = parts?.[index];
  if (!parts || !part)
    return undefined;
  const next = parts[index + 1];
  if (!next)
    return `Hit the ${PLAN_LABELS[part.plan]} limit.`;
  return next.plan === part.plan
    ? `Hit the ${PLAN_LABELS[part.plan]} limit before the free reset.`
    : `Hit the ${PLAN_LABELS[part.plan]} limit before the switch to ${PLAN_LABELS[next.plan]}.`;
}

/** The one note a week's peak needs: the plan whose limit a restarted week hit, else that no reading backs it (the "~" says the rest). */
function peakNote(week: WeekRow): string | undefined {
  return hitPlanTip(week) ?? (week.source === 'estimated' ? 'Estimated from transcripts.' : undefined);
}

/** The restart pill shows only its icon: its tooltip names it, then lists the week's parts. */
function restartPillTip(week: WeekRow, timeZone: string): ReactNode {
  return (
    <>
      <strong>{isReset(week) ? 'Free reset' : 'Plan change'}</strong>
      {`\n${restartTip(week, timeZone)}`}
    </>
  );
}

/** The parts of a week whose usage restarted, each drawn and listed on its own plan; absent for any other week. */
const partsOf = (week: WeekRow) => (week.parts && week.parts.length > 1 ? week.parts : undefined);

const barClass = ({ hit, percentEstimated }: { hit?: true; percentEstimated?: true }) => `wk-bar${hit ? ' hit' : percentEstimated ? ' estimated' : ''}`;

/** A bold title, then one line each. */
function readout(title: string, lines: readonly (string | false | undefined)[]): ReactNode {
  return (
    <>
      <strong>{title}</strong>
      {lines.filter(Boolean).map(line => `\n${line}`).join('')}
    </>
  );
}

/** The tooltip of a bar: the week's dates as its title, then what the bar does not say. The week list holds the rest. */
function barTip(week: WeekRow, planFit: PlanFitInput, summary: Summary): ReactNode {
  const fit = uncappedOf(planFit, week);
  return readout(formatWeekRange(week, summary.timeZone), [fit && `${uncappedText(fit.demand)} without the limit`, peakNote(week)]);
}

/** The tooltip of one part of a restarted week's bar: its span, its % when its label is dropped, and its estimate without the limit. */
function partBarTip(week: WeekRow, index: number, planFit: PlanFitInput, timeZone: string, labelShown: boolean): ReactNode {
  const { lines, title } = partTip(week, index, timeZone, !labelShown);
  const uncapped = partUncapped(planFit, week, index);
  return readout(title, [...lines, uncapped !== undefined && `${uncappedText(uncapped)} without the limit`]);
}

function Tiles({ summary, view }: { summary: Summary; view: LoadedView }) {
  const { planFit, weekHistory: { stats, weeks } } = view.history;
  const uncapped = uncappedMedian(planFit, stats.medianPercent);
  const unused = stats.unusedValue;
  return (
    <section aria-label="Weeks summary" className="card">
      <div className="tile-grid tile-row weeks-tiles">
        <Tile foot={weeksSpan(weeks, summary.timeZone)} label="Weeks" value={weeks.length} />
        <Tile
          foot={`${stats.blocked} blocked by a rate limit`}
          hint={`Weeks whose measured or estimated (~) peak reached ${summary.weekLimitThreshold}% (set in Settings).\nBlocked: Claude Code showed a rate-limit message.`}
          label="Hit the limit"
          tone={stats.hit > 0 ? 'cap' : undefined}
          value={(
            <>
              {stats.hit > 0 && <HitIcon size={20} />}
              {stats.hit}
            </>
          )}
        />
        <Tile
          foot={uncapped === undefined ? undefined : `${uncappedText(uncapped)} without the limit`}
          label="Median peak"
          value={stats.medianPercent === undefined ? '–' : formatPercent(stats.medianPercent)}
        />
        <Tile
          foot="per week"
          label="Median cost"
          value={stats.medianCost === undefined ? '–' : formatDollars(stats.medianCost)}
        />
        {hasUnused(weeks) && (
          <Tile
            foot={unused && `over ${unused.weeks} ${unused.weeks === 1 ? 'week' : 'weeks'}`}
            hint="What the weekly limit left unused at each reset was worth."
            label="Unused value"
            value={unusedTotalText(stats)}
          />
        )}
      </div>
    </section>
  );
}

const heightOf = (percent: number) => `${Math.min(percent, CHART_TOP) / CHART_TOP * 100}%`;

/** One bar per week, oldest left: the peak, with the limit and the median week as lines. */
function PeakChart({ summary, view }: { summary: Summary; view: LoadedView }) {
  const { planFit, weekHistory: { stats, weeks } } = view.history;
  const median = stats.medianPercent;
  const tip = useTip();
  const { height, ref, width } = useWidth();
  const bars = [...weeks].reverse();
  const { weekLimitThreshold } = summary;
  const perBar = width === undefined ? undefined : width / bars.length;
  const valueStep = labelStep(perBar, VALUE_WIDTH);
  const dateStep = labelStep(perBar, DATE_WIDTH);
  const restarts = restartLines(bars.map(week => (partsOf(week) ? restartText(week) : undefined)), perBar);
  // Counted from the newest week, which always keeps its labels.
  const every = (step: number, index: number) => (bars.length - 1 - index) % step === 0;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Peak per week</h2>
        <span className="card-subtitle">% of the weekly limit</span>
        <InfoTip label="About peak per week">
          {'Each week on the plan it ran on.\nA week whose usage restarted shows one bar per part.'}
        </InfoTip>
      </div>
      <div className={bars.some(partsOf) ? 'wk-chart restarts' : 'wk-chart'}>
        <div aria-label="Peak per week" className="wk-plot" role="group">
          {PEAK_TICKS.map(tick => (
            <span aria-hidden="true" className="wk-tick" key={tick} style={{ top: `${100 - tick / CHART_TOP * 100}%` }}>{`${tick}%`}</span>
          ))}
          <span aria-hidden="true" className="wk-limit" style={{ top: `${100 - 100 / CHART_TOP * 100}%` }}>
            <span>limit 100%</span>
          </span>
          {median !== undefined && (
            <span aria-hidden="true" className="wk-median" style={{ top: `${100 - Math.min(median, CHART_TOP) / CHART_TOP * 100}%` }}>
              <span>{`median ${formatPercent(median)}`}</span>
            </span>
          )}
          <div className="wk-bars" ref={ref}>
            {bars.map((week, index) => {
              const peak = week.planPercent ?? week.percent;
              const parts = partsOf(week);
              const layout = parts && partLayout(parts.length);
              const labels = parts && partLabels(parts.map(part => ({ hit: part.hit, percent: part.planPercent, text: partText(part) })), perBar, height).map(fits => fits && every(valueStep, index));
              return (
                // A restarted week's parts each answer with their own tooltip, so its column has none.
                <div className="wk-col" key={week.start} {...(parts ? {} : tip(barTip(week, planFit, summary)))}>
                  {parts?.map((part, i) => (
                    <div className="wk-part" key={part.start} style={{ left: `${layout![i]!.left}%`, width: `${layout![i]!.width}%` }} {...tip(partBarTip(week, i, planFit, summary.timeZone, labels![i]!))}>
                      <div className="wk-part-bar" style={{ left: `${layout![i]!.barLeft}%`, right: `${layout![i]!.barRight}%` }}>
                        <span className={barClass(part)} style={{ height: heightOf(part.planPercent) }} />
                        {labels![i] && (
                          <span className={`wk-value${part.hit ? ' hit' : ''}`} style={{ bottom: `calc(${heightOf(part.planPercent)} + 4px)` }}>{partText(part)}</span>
                        )}
                      </div>
                    </div>
                  ))}
                  {!parts && peak !== undefined && (
                    <span className={barClass(week)} style={{ height: heightOf(peak) }} />
                  )}
                  {!parts && peak !== undefined && every(valueStep, index) && (
                    <span className={`wk-value${week.hit ? ' hit' : ''}`} style={{ bottom: `calc(${heightOf(peak)} + 4px)` }}>{percentText(week)}</span>
                  )}
                  {every(dateStep, index) && <span className={week.inProgress ? 'wk-date now' : 'wk-date'}>{barDate(week.start, summary.timeZone)}</span>}
                  {/* Under a restarted week whether its date shows or not; only a newer restart too close for both lines drops it. */}
                  {restarts[index] && <span className="wk-restart">{restartText(week)}</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <ul className="legend wk-legend">
        <li>
          <span className="legend-swatch" />
          peak of the week
        </li>
        {bars.some(week => (partsOf(week) ?? [week]).some(bar => bar.percentEstimated && !bar.hit)) && (
          <li>
            <span className="legend-swatch estimated" />
            estimated
          </li>
        )}
        {bars.some(week => week.hit) && (
          <li>
            <span className="legend-swatch over" />
            {`hit the limit (${weekLimitThreshold}% or more)`}
          </li>
        )}
        {median !== undefined && (
          <li>
            <span className="wk-swatch-median" />
            median week
          </li>
        )}
      </ul>
    </section>
  );
}

function List({ summary, view }: { summary: Summary; view: LoadedView }) {
  const { limitThreshold, timeZone } = summary;
  const { planFit, weekHistory: { weeks } } = view.history;
  const tip = useTip();
  const { end, page, pages, setPage, start } = usePage(weeks.length, LIST_ROWS, `${view.range.from}-${view.range.to}`);
  const uncappeds = weeks.map(week => uncappedOf(planFit, week));
  const uncappedTexts = uncappeds.map(uncapped => (uncapped ? uncappedText(uncapped.demand) : ''));
  // Empty on every row, a single one included; the same estimate on every row goes too.
  const showUncapped = uncappedTexts.some(text => text !== '') && !isUniform(uncappedTexts);
  // Like the estimate's: a column empty on every row goes.
  const showUnused = weeks.some(week => unusedText(week) !== '');
  const bounds = heatBounds(weeks);
  const legend = heatLegend(bounds);
  return (
    <section className="card cost-card">
      <div className="card-head">
        <h2>Week list</h2>
        <span className="card-subtitle">{weeks.length === 1 ? '1 week' : `${weeks.length} weeks, newest first`}</span>
      </div>
      <div className="cost-scroll">
        <table className="cost-table week-table">
          <thead>
            <tr>
              <th scope="col">Week</th>
              <th className="cost-bar" scope="col">
                <span className="week-head">
                  Cost per day
                  <InfoTip label="About cost per day">{`Each cell is the cost of 24 hours from the weekly reset (${resetText(weeks[0]!.start, timeZone)}), not of a calendar day.`}</InfoTip>
                </span>
              </th>
              <th className="week-left" scope="col">Peak</th>
              {showUncapped && (
                <th scope="col">
                  <span className="week-head">
                    Without the limit
                    <InfoTip label="About without the limit">{UNCAPPED_HINT}</InfoTip>
                  </span>
                </th>
              )}
              {showUnused && (
                <th scope="col">
                  <span className="week-head">
                    Unused value
                    <InfoTip label="About unused value">{'What the weekly limit left unused at the reset was worth.\nThe week in progress: what its room left is worth.'}</InfoTip>
                  </span>
                </th>
              )}
              <th scope="col">
                <span className="week-head">
                  Cost
                  <InfoTip label="About cost">API-equivalent cost of the week's Claude Code messages.</InfoTip>
                </span>
              </th>
              <th className="week-left" scope="col">
                <span className="week-head">
                  Sessions
                  <InfoTip label="About sessions">
                    {'5-hour windows started in the week.\n'}
                    <HitIcon size={13} />
                    {` peak ≥ ${limitThreshold}%\n`}
                    <BlockedIcon size={13} />
                    {' blocked by a rate limit'}
                  </InfoTip>
                </span>
              </th>
              <th className="week-left" scope="col">Projects</th>
            </tr>
          </thead>
          <tbody>
            {weeks.slice(start, end).map((week, index) => {
              const uncapped = uncappeds[start + index];
              const flag = sessionsFlag(week);
              const counts = sessionsCounts(week);
              const headers = dayHeaders(week.start, timeZone);
              const hitTip = hitPlanTip(week);
              const parts = partsOf(week);
              // Left in a week that hit the limit without it stopping you: dimmed, as so little is hard to use.
              const near = !week.inProgress && week.unusedNearLimit && unusedText(week) !== '';
              return (
                <tr key={week.start}>
                  <th scope="row">
                    <span className="cost-name">
                      <span {...tip(formatWeekRange(week, timeZone))}>{formatSessionDay(dayKey(Date.parse(week.start), timeZone))}</span>
                      {week.inProgress && (
                        <span className="week-pill" {...tip(<strong>In progress</strong>)}>
                          <ProgressIcon size={13} />
                          <span className="week-pill-label">in progress</span>
                        </span>
                      )}
                      {isRestarted(week) && (
                        <span className="week-pill" {...tip(restartPillTip(week, timeZone))}>
                          {isReset(week) ? <ResetIcon size={13} /> : <PlanChangeIcon size={13} />}
                          <span className="week-pill-label">{isReset(week) ? 'free reset' : 'plan change'}</span>
                        </span>
                      )}
                    </span>
                  </th>
                  <td className="cost-bar week-days">
                    <div className="week-cells">
                      {week.days.map((cost, i) => (
                        <span
                          className={cost === null ? 'week-cell later' : `week-cell heat-${heatLevel(cost, bounds)}`}
                          key={headers[i]}
                          {...(cost === null ? {} : tip(`${headers[i]}: ${formatUsd(cost)}`, { focusable: false }))}
                        >
                          {cost === null ? '' : formatDollars(cost)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="cost-meta week-peak-cell" {...(hitTip ? tip(hitTip) : {})}>
                    {parts
                      ? (
                          <div className="week-peak parts">
                            {parts.map((part, i) => (
                              <Fragment key={part.start}>
                                {i > 0 && ' → '}
                                <strong className={part.hit ? 'week-peak-text hit' : 'week-peak-text'}>{partText(part)}</strong>
                              </Fragment>
                            ))}
                          </div>
                        )
                      : (
                          <div className="week-peak">
                            <strong className={week.hit ? 'week-peak-text hit' : 'week-peak-text'}>{percentText(week)}</strong>
                          </div>
                        )}
                  </td>
                  {showUncapped && <td className="cost-meta week-uncapped cost-more" {...(uncapped ? tip(uncappedTip(week, uncapped, planFit.plan, timeZone)) : {})}>{uncappedTexts[start + index]}</td>}
                  {showUnused && <td className={`cost-meta week-unused cost-more${week.inProgress ? ' left' : near ? ' near' : ''}`} {...(near ? tip(NEAR_LIMIT_TIP) : {})}>{unusedText(week)}</td>}
                  <td className="cost-cost">{formatUsd(week.cost)}</td>
                  <td className="cost-meta week-sessions cost-more">
                    <span className="week-count" data-unit={week.sessions === 1 ? 'session' : 'sessions'}>{week.sessions}</span>
                    {flag && (
                      <span aria-label={flag} className="week-pill crit" role="img" {...tip(sessionsTip(week, limitThreshold))}>
                        {counts.hit > 0 && (
                          <span className="week-pill-part">
                            <HitIcon size={13} />
                            {counts.hit}
                          </span>
                        )}
                        {counts.blocked > 0 && (
                          <span className="week-pill-part">
                            <BlockedIcon size={13} />
                            {counts.blocked}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="cost-meta week-projects" {...(week.projects.length > 0 ? tip(week.projects.map(p => p.path).join('\n')) : {})}>{projectsText(week)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="legend week-legend">
        <li>
          <span className="week-swatch heat-0" />
          $0
        </li>
        {legend.map((text, i) => (
          <li key={text}>
            <span className={`week-swatch heat-${i + 1}`} />
            {text}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="card-foot">
          <span>{`${start + 1}–${end} of ${weeks.length}`}</span>
          <Pager canNext={page < pages - 1} canPrevious={page > 0} label="Week list pages" onNext={() => setPage(page + 1)} onPrevious={() => setPage(page - 1)} />
        </div>
      )}
    </section>
  );
}

/** Past weekly windows: summary tiles, the peak of each week as a bar, and the list with each day's cost. */
export function Weeks({ summary, view }: { summary: Summary; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {loaded => (loaded.history.weekHistory.weeks.length === 0
        ? <p className="empty">No weekly window in this range.</p>
        : (
            <>
              <Tiles summary={summary} view={loaded} />
              <PeakChart summary={summary} view={loaded} />
              <List summary={summary} view={loaded} />
            </>
          ))}
    </RangeFrame>
  );
}
