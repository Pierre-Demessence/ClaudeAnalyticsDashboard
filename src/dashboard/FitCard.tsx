import { CircleAlert } from 'lucide-react';

import type { Plan } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { WEEK_MS } from '@/core/calibration';
import { PLAN_LABELS, WEEKLY_MULTIPLIERS } from '@/core/plans';
import { CollectionFacts } from '@/dashboard/CollectionFacts';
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
  const { calibration, fiveHourCalibration, generatedAt, plan, unknownModels } = summary;
  const weeks = calibration ? Math.ceil((Date.parse(generatedAt) - Date.parse(calibration.from)) / WEEK_MS) : 0;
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
                  hint="The usual gap between the fit and your readings, in points of the weekly limit. Large values mean the projections are rough."
                  label="Typical error"
                  value={`±${calibration.rmse.toFixed(1)}`}
                />
              </div>
              <dl className="facts">
                <dt>Readings used</dt>
                <dd>{`${calibration.n}, last ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`}</dd>
                {fiveHourCalibration && (
                  <>
                    <dt>
                      5-hour fit
                      <InfoTip label="About the 5-hour fit">The same fit on the 5-hour limit, from readings of 5% or more. The endpoint gives no Claude Code share there, so claude.ai use counts as Claude Code.</InfoTip>
                    </dt>
                    <dd>{`${per100(fiveHourCalibration.k)} per $100, ±${fiveHourCalibration.rmse.toFixed(1)} pts${fiveHourCalibration.borrowedFrom ? ` (from ${PLAN_LABELS[fiveHourCalibration.borrowedFrom]})` : ''}`}</dd>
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
        : <p className="note">Needs at least 3 readings of 5% or more on the current plan.</p>}
      <CollectionFacts summary={summary} />
      {unknownModels.length > 0 && (
        <p className="status-bad">
          <CircleAlert aria-hidden="true" className="icon-inline" size={16} />
          {`No price for ${unknownModels.join(', ')}: counted as $0.`}
        </p>
      )}
    </section>
  );
}
