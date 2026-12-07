import type { PlanFitInput } from '@/core/planFit';
import type { ShiftPair } from '@/core/shifts';
import type { Plan } from '@/core/types';

import { dayKey } from '@/core/aggregate';
import { PLAN_LABELS, PLANS } from '@/core/plans';
import { CHART_CAP, chartBars } from '@/dashboard/plansData';
import { formatSessionDay } from '@/dashboard/sessionsData';
import { InfoTip } from '@/dashboard/Tip';
import { Toggle } from '@/dashboard/Toggle';
import { useTip } from '@/dashboard/useTip';
import { useWidth } from '@/dashboard/useWidth';
import { DATE_WIDTH, labelStep, SCALE_TICKS, VALUE_WIDTH } from '@/dashboard/weeksData';
import '@/dashboard/weeks.css';
import '@/dashboard/plans.css';

interface Props {
  input: PlanFitInput;
  /** The what-if's source and target. */
  pair: ShiftPair;
  plan: Plan;
  /** Share of the source's work moved to the target. */
  share: number;
  timeZone: string;
  onPlanChange: (plan: Plan) => void;
}

const top = (percent: number) => `${100 - percent / CHART_CAP * 100}%`;

/** The finished weeks, each as a % of the chosen plan's weekly limit; drawn with the Weeks tab's chart parts, so the two read alike. */
export function FitChart({ input, onPlanChange, pair, plan, share, timeZone }: Props) {
  const tip = useTip();
  const { ref, width } = useWidth();
  const bars = chartBars(input, plan, share, timeZone, pair);
  const perBar = width === undefined ? undefined : width / bars.length;
  const valueStep = labelStep(perBar, VALUE_WIDTH);
  const dateStep = labelStep(perBar, DATE_WIDTH);
  // Counted from the newest week, which always keeps its labels.
  const every = (step: number, index: number) => (bars.length - 1 - index) % step === 0;
  return (
    <section className="card">
      <div className="card-head">
        <h2>Each past week on</h2>
        <span className="card-subtitle">% of the weekly limit</span>
        <InfoTip label="About the estimates">
          Hatched: the hidden days of the week, filled at your typical pace.
        </InfoTip>
        <span className="card-head-spacer" />
        <Toggle label="Plan shown in the chart" onChange={onPlanChange} options={PLANS.map(p => [p, PLAN_LABELS[p]])} value={plan} />
      </div>
      <div className="wk-chart fit-chart">
        <div aria-label="Each past week as a share of the weekly limit" className="wk-plot" role="group">
          {SCALE_TICKS.map(tick => (
            <span aria-hidden="true" className="wk-tick" key={tick} style={{ top: top(tick) }}>{`${tick}%`}</span>
          ))}
          <span aria-hidden="true" className="wk-limit" style={{ top: top(100) }}>
            <span>limit 100%</span>
          </span>
          <div className="wk-bars" ref={ref}>
            {bars.map((bar, index) => (
              <div
                className="wk-col"
                key={bar.start}
                {...tip(
                  <>
                    <strong>{`Week of ${formatSessionDay(dayKey(Date.parse(bar.start), timeZone))}`}</strong>
                    {`\n${bar.tip}`}
                  </>,
                )}
              >
                <span className={bar.over ? 'wk-bar hit' : bar.estimated ? 'wk-bar estimated' : 'wk-bar'} style={{ height: `${bar.height}%` }} />
                {bar.floorHeight !== undefined && <span className={bar.over ? 'wk-bar fit-bar-floor hit' : 'wk-bar fit-bar-floor'} style={{ height: `${bar.floorHeight}%` }} />}
                {every(valueStep, index) && (
                  <span className={bar.over ? 'wk-value hit' : 'wk-value'} style={{ bottom: `calc(${bar.height}% + 4px)` }}>
                    <span>{bar.label}</span>
                  </span>
                )}
                {every(dateStep, index) && <span className="wk-date">{bar.date}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
      <ul className="legend wk-legend fit-legend">
        {/* Solid: a whole bar that fits, or the use read under an estimate's stripes. */}
        {bars.some(b => (!b.over && !b.estimated) || b.floorHeight !== undefined) && (
          <li>
            <span className="legend-swatch" />
            measured
          </li>
        )}
        {bars.some(b => b.estimated) && (
          <li>
            <span className="legend-swatch estimated" />
            estimated
          </li>
        )}
        <li className="fit-legend-limit">
          <span className="fit-swatch-limit" />
          limit (100%)
        </li>
        {bars.some(b => b.over) && (
          <li>
            <span className="legend-swatch over" />
            {`over the limit (cut at ${CHART_CAP}%)`}
          </li>
        )}
      </ul>
    </section>
  );
}
