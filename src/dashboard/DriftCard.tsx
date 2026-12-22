import { TriangleAlert } from 'lucide-react';

import type { DriftWindow } from '@/core/limits';
import type { Summary } from '@/dashboard/api';

import { WEEK_MS } from '@/core/calibration';
import { isOff, MIN_DRIFT_WEEKS, OFF_THRESHOLD } from '@/core/limits';
import { driftScale, tickText } from '@/dashboard/calibrationData';
import { formatDateTime, formatDay, formatUsd } from '@/dashboard/format';
import { useTip } from '@/dashboard/useTip';
import { useWidth } from '@/dashboard/useWidth';
import { DATE_WIDTH, labelStep, VALUE_WIDTH } from '@/dashboard/weeksData';
import '@/dashboard/calibration.css';

const startOf = (window: DriftWindow) => new Date(Date.parse(window.resetsAt) - WEEK_MS).toISOString();

/** Weekly % used per $100 of usage, week by week, as dots on a scale zoomed around the usual ratio: a silent change of the limit shows as a run of dots off the band. */
export function DriftCard({ summary }: { summary: Summary }) {
  const { drift, shift, usual } = summary.limits;
  const tip = useTip();
  const { ref, width } = useWidth();
  const completed = drift.filter(w => !w.current).length;
  const scale = driftScale(drift.map(w => w.ratio), usual);
  const top = (value: number) => (scale.hi - value) / (scale.hi - scale.lo) * 100;
  // Dates are thinned from the newest week back, so the last one is always there.
  const perColumn = width === undefined ? undefined : width / drift.length;
  const dateStep = labelStep(perColumn, DATE_WIDTH);
  const valueStep = labelStep(perColumn, VALUE_WIDTH);

  return (
    <section className="card cal-card">
      <div className="card-head">
        <h2>Limit drift</h2>
        <span className="card-subtitle">weekly % used per $100 of usage, by week</span>
      </div>
      {shift && (
        <p className="cal-alert">
          <TriangleAlert aria-hidden="true" className="icon-warning" size={16} />
          <span>
            <strong>{`Since the week of ${formatDay(shift.since)}, $100 costs ${Math.round(Math.abs(shift.change))}% ${shift.change > 0 ? 'more' : 'less'} of the limit.`}</strong>
            {' The limit may have changed; the calibration follows recent readings.'}
          </span>
        </p>
      )}
      {drift.length === 0
        ? <p className="empty">No weekly window with a reading of 10% or more on this plan yet.</p>
        : (
            <>
              <div aria-label="Weekly limit used per $100, by week" className="drift-plot" ref={ref} role="group">
                {scale.ticks.map(tick => <span className="drift-tick" key={tick} style={{ top: `${top(tick)}%` }}>{tickText(tick)}</span>)}
                {usual !== undefined && (
                  <>
                    <div className="drift-band" style={{ height: `${top(usual * (1 - OFF_THRESHOLD)) - top(usual * (1 + OFF_THRESHOLD))}%`, top: `${top(usual * (1 + OFF_THRESHOLD))}%` }} />
                    <div className="drift-usual" style={{ top: `${top(usual)}%` }}>
                      <span>{`usual ${usual.toFixed(1)}%`}</span>
                    </div>
                  </>
                )}
                <div className="drift-cols">
                  {drift.map((window, index) => {
                    const off = usual !== undefined && isOff(window.ratio, usual);
                    const dates = `${formatDay(startOf(window))} – ${formatDay(window.resetsAt)}`;
                    const at = top(window.ratio);
                    return (
                      <div
                        className="drift-col"
                        key={window.resetsAt}
                        {...tip(
                          <>
                            <strong>{`${window.current ? 'This week (so far): ' : 'Week of '}${dates}`}</strong>
                            <br />
                            {`${window.ratio.toFixed(1)}% of the weekly limit per $100`}
                            <br />
                            {`${formatUsd(window.cost)} of usage, Claude Code ${Math.round(window.claudeCode)}% of the weekly %`}
                            {window.offer && (
                              <>
                                <br />
                                {`${window.offer}× usage, counted at the normal rate`}
                              </>
                            )}
                            {window.from && (
                              <>
                                <br />
                                {`Counted from ${formatDateTime(window.from)}: the week restarted`}
                              </>
                            )}
                            {off && (
                              <>
                                <br />
                                {`More than 15% off the usual ${usual.toFixed(1)}%`}
                              </>
                            )}
                          </>,
                        )}
                      >
                        {usual !== undefined && <span className={off ? 'drift-stem off' : 'drift-stem'} style={{ height: `${Math.abs(at - top(usual))}%`, top: `${Math.min(at, top(usual))}%` }} />}
                        <span className={off ? 'drift-dot off' : 'drift-dot'} style={{ top: `${at}%` }} />
                        {(drift.length - 1 - index) % valueStep === 0 && <span className={off ? 'drift-value off' : 'drift-value'} style={{ top: `${at}%` }}>{window.ratio.toFixed(1)}</span>}
                        {(drift.length - 1 - index) % dateStep === 0 && <span className="drift-date">{formatDay(startOf(window))}</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
              {usual === undefined && (
                <p className="note">{`Drift needs ${MIN_DRIFT_WEEKS} completed weeks with a reading of 10% or more on this plan; ${completed} so far.`}</p>
              )}
              <ul className="legend">
                <li>
                  <span className="drift-key dot" />
                  {usual === undefined ? 'week' : 'near your usual ratio'}
                </li>
                {usual !== undefined && (
                  <>
                    <li>
                      <span className="drift-key square" />
                      more than 15% off
                    </li>
                    <li>
                      <span className="drift-key line" />
                      usual: median of past weeks
                    </li>
                    <li>
                      <span className="drift-key band" />
                      within 15%
                    </li>
                  </>
                )}
              </ul>
            </>
          )}
    </section>
  );
}
