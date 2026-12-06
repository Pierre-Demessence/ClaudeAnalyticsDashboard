import type { MultiplierCheck } from '@/core/multipliers';

import { MIN_DRIFT_WEEKS } from '@/core/limits';
import { PLAN_LABELS, WEEKLY_MULTIPLIERS } from '@/core/plans';
import { ratioPosition, ratioScale, ratioTicks } from '@/dashboard/plansData';
import { InfoTip } from '@/dashboard/Tip';
import '@/dashboard/plans.css';

const times = (value: number) => `${value.toFixed(1)}×`;

function Row({ check, scale }: { check: MultiplierCheck; scale: number }) {
  const { advertised, from, measured, to } = check;
  const range = measured && `${times(measured.low)}–${times(measured.high)}`;
  return (
    <div className="mult-row">
      <div className="mult-head">
        <strong>{`${PLAN_LABELS[from]} → ${PLAN_LABELS[to]}`}</strong>
        <span className="mult-text">{measured ? `measured ${times(measured.value)} (${range})` : 'not measured'}</span>
      </div>
      <div className="mult-track">
        {measured && <span className="mult-range" style={{ left: ratioPosition(measured.low, scale), width: `calc(${ratioPosition(measured.high, scale)} - ${ratioPosition(measured.low, scale)})` }} />}
        <span className="mult-advertised" style={{ left: ratioPosition(advertised, scale) }} />
        {measured && <span className="mult-measured" style={{ left: ratioPosition(measured.value, scale) }} />}
      </div>
      <div aria-hidden="true" className="mult-scale">
        {ratioTicks(scale).map(text => <span key={text}>{text}</span>)}
      </div>
      <span className="mult-sub">
        {measured
          ? `advertised ${advertised}×; ${measured.fromWeeks} weeks on ${PLAN_LABELS[from]}, ${measured.toWeeks} on ${PLAN_LABELS[to]}`
          : `needs ${MIN_DRIFT_WEEKS} completed weeks on each plan; the advertised ${advertised}× is used`}
      </span>
    </div>
  );
}

/** How far the advertised plan multipliers, which every conversion on this tab uses, match your own weeks. */
export function MultipliersCard({ multipliers }: { multipliers: readonly MultiplierCheck[] }) {
  const scale = ratioScale(multipliers);
  const anyMeasured = multipliers.some(m => m.measured);
  return (
    <section className="card">
      <div className="card-head">
        <h2>How far to trust the conversions</h2>
        <InfoTip label="About the conversions">
          {`Advertised: ${WEEKLY_MULTIPLIERS.max5}× and ${WEEKLY_MULTIPLIERS.max20}× Pro.\nMeasured: your completed weeks, per $100 of Claude Code use. Approximate.`}
        </InfoTip>
      </div>
      {multipliers.map(check => <Row check={check} key={check.from} scale={scale} />)}
      <ul className="legend">
        {anyMeasured && (
          <>
            <li>
              <span className="mult-dot" />
              measured
            </li>
            <li>
              <span className="mult-bracket" />
              likely range
            </li>
          </>
        )}
        <li>
          <span className="mult-swatch-advertised" />
          advertised
        </li>
      </ul>
    </section>
  );
}
