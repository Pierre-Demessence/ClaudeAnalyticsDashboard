import { CircleAlert } from 'lucide-react';

import type { Plan } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { WEEK_MS } from '@/core/calibration';
import { PLAN_LABELS, WEEKLY_MULTIPLIERS } from '@/core/plans';
import { CollectionFacts } from '@/dashboard/CollectionFacts';
import { formatDayTime } from '@/dashboard/format';
import { modelLabel } from '@/dashboard/models';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import '@/dashboard/calibration.css';

const per100 = (k: number) => `${(k * 100).toFixed(1)}%`;

/** "Max is 5× Pro", or "Pro is 1/5 of Max". */
function multiplierSentence(plan: Plan, from: Plan): string {
  const ratio = WEEKLY_MULTIPLIERS[plan] / WEEKLY_MULTIPLIERS[from];
  return ratio >= 1
    ? `${PLAN_LABELS[plan]} is ${ratio}× ${PLAN_LABELS[from]}`
    : `${PLAN_LABELS[plan]} is 1/${1 / ratio} of ${PLAN_LABELS[from]}`;
}

/** The fit that turns API-equivalent cost into a % of the limit, then what the last collector run did. */
export function FitCard({ summary }: { summary: Summary }) {
  const { borrowedPrices, calibration, current, fiveHourCalibration, generatedAt, offer, plan, unknownModels } = summary;
  const weekCalibration = current?.weekCalibration;
  const weeks = calibration ? Math.ceil((Date.parse(generatedAt) - Date.parse(calibration.from)) / WEEK_MS) : 0;
  // A model and its dated id read the same: one line for both.
  const borrowed = [...new Set(borrowedPrices.map(({ model, pricedAs }) => `No price for ${modelLabel(model)} yet: counted as ${modelLabel(pricedAs)}.`))];
  const offerRow = offer && (
    <>
      <dt>Offer</dt>
      <dd>{`${offer.multiplier}× usage until ${formatDayTime(offer.to)}`}</dd>
    </>
  );
  return (
    <section className="card cal-card">
      <div className="card-head">
        <h2>Calibration</h2>
        <span className="card-subtitle">{`${PLAN_LABELS[plan]} plan`}</span>
      </div>
      {calibration
        ? (
            <>
              <div className="tile-pair">
                <Tile foot="of the weekly limit" label="Per $100" value={per100(calibration.k)} />
                <Tile
                  foot="points"
                  hint="The usual gap between the fit and your readings. Large means rough projections."
                  label="Typical error"
                  value={`±${calibration.rmse.toFixed(1)}`}
                />
              </div>
              <dl className="facts">
                {offerRow}
                <dt>Readings used</dt>
                <dd>{`${calibration.n}, last ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`}</dd>
                {fiveHourCalibration && (
                  <>
                    <dt>
                      5-hour fit
                      <InfoTip label="About the 5-hour fit">The same fit on the 5-hour limit, where claude.ai use counts as Claude Code.</InfoTip>
                    </dt>
                    <dd>{`${per100(fiveHourCalibration.k)} per $100, ±${fiveHourCalibration.rmse.toFixed(1)} pts${fiveHourCalibration.borrowedFrom ? ` (from ${PLAN_LABELS[fiveHourCalibration.borrowedFrom]})` : ''}`}</dd>
                  </>
                )}
                {weekCalibration && (
                  <>
                    <dt>
                      This week
                      <InfoTip label="About this week's fit">The same fit on this week's readings alone. The week's forecast and pace use it.</InfoTip>
                    </dt>
                    <dd>{`${per100(weekCalibration.k)} per $100, ±${weekCalibration.rmse.toFixed(1)} pts`}</dd>
                  </>
                )}
                <dt>
                  Fitted on
                  <InfoTip label="About the fit">Your readings on the current plan, recent ones weighted more. A large typical error means the projections are rough.</InfoTip>
                </dt>
                <dd>readings of 5% or more</dd>
              </dl>
              {calibration.borrowedFrom && (
                <p className="cal-alert">
                  <CircleAlert aria-hidden="true" className="icon-warning" size={16} />
                  <span>{`Borrowed from your ${PLAN_LABELS[calibration.borrowedFrom]} readings and converted with the advertised limits (${multiplierSentence(plan, calibration.borrowedFrom)}) until ${PLAN_LABELS[plan]} has 3 readings of 5% or more, so the projections are rough.`}</span>
                </p>
              )}
            </>
          )
        : (
            <>
              <p className="note">Needs at least 3 readings of 5% or more on the current plan.</p>
              {offerRow && <dl className="facts">{offerRow}</dl>}
            </>
          )}
      <CollectionFacts summary={summary} />
      {borrowed.map(text => (
        <p className="status-bad" key={text}>
          <CircleAlert aria-hidden="true" className="icon-inline" size={16} />
          {text}
        </p>
      ))}
      {unknownModels.length > 0 && (
        <p className="status-bad">
          <CircleAlert aria-hidden="true" className="icon-inline" size={16} />
          {`No price for ${unknownModels.join(', ')}: counted as $0.`}
        </p>
      )}
    </section>
  );
}
