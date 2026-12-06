import type { PlanFit, PlanFitInput } from '@/core/planFit';

import { PLAN_LABELS } from '@/core/plans';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { formatDollars } from '@/dashboard/format';
import { cardVerdict, estimateText, FIT_KIND, hoursText, meterWidth, valueText } from '@/dashboard/plansData';
import { InfoTip } from '@/dashboard/Tip';
import { VerdictBox } from '@/dashboard/VerdictBox';
import '@/dashboard/plans.css';

/** The bar of an estimate: hatched when it holds time the limit hid, with the minimum solid on top; the mark is the limit. */
function Bar({ floor, percent }: { floor: number; percent: number }) {
  const hidden = estimateText(percent, floor).minimum !== undefined;
  const over = percent >= 100;
  return (
    <span className="plan-track">
      <span className={over ? 'plan-bar over' : hidden ? 'plan-bar estimated' : 'plan-bar'} style={{ width: meterWidth(percent) }} />
      {hidden && <span className={over ? 'plan-bar plan-bar-floor over' : 'plan-bar plan-bar-floor'} style={{ width: meterWidth(floor) }} />}
      <span className="plan-limit" />
    </span>
  );
}

function Metric({ floor, label, percent }: { floor: number; label: string; percent: number }) {
  const { main, minimum } = estimateText(percent, floor);
  return (
    <div className="fit-metric">
      <span className="tile-label">{label}</span>
      <span className="fit-value">
        <strong>{main}</strong>
        {minimum && <span className="fit-minimum">{minimum}</span>}
      </span>
      <Bar floor={floor} percent={percent} />
    </div>
  );
}

function PlanCard({ fit, input, isCurrent }: { fit: PlanFit; input: PlanFitInput; isCurrent: boolean }) {
  const verdict = cardVerdict(fit);
  return (
    <article className={isCurrent ? 'card fit-card current' : 'card fit-card'}>
      <div className="card-head">
        <h2>{PLAN_LABELS[fit.plan]}</h2>
        {isCurrent && <span className="fit-tag">current</span>}
        <span className="card-head-spacer" />
        <span className="card-subtitle">{`${formatDollars(fit.price)} / month`}</span>
      </div>
      <Metric floor={fit.typicalFloor} label="Typical week" percent={fit.typical} />
      <Metric floor={fit.busiestFloor} label="Busiest week" percent={fit.busiest} />
      <dl className="fit-facts">
        <div>
          <dt>
            Blocked a month
            <InfoTip label="About blocked time">
              How long a plan&apos;s limits would have kept you waiting, per month.
            </InfoTip>
          </dt>
          <dd>{hoursText(fit.blockedPerMonth)}</dd>
        </div>
        <div>
          <dt>
            Weeks cut short
            <InfoTip label="About weeks cut short">
              Weeks that ran out before their reset.
            </InfoTip>
          </dt>
          <dd>{`${fit.weeksCut} of ${input.weeks.length}`}</dd>
        </div>
        <div>
          <dt>5-hour capped</dt>
          <dd>{fit.sessionsCapped === undefined ? 'no limit' : `${fit.sessionsCapped} of ${input.sessions.length}`}</dd>
        </div>
        <div>
          <dt>
            API value per $ paid
            <InfoTip label="About API value per dollar paid">
              A typical month of your usage at API prices, up to this plan&apos;s limit, per dollar of its price.
            </InfoTip>
          </dt>
          <dd>{valueText(fit.apiValueRatio)}</dd>
        </div>
      </dl>
      <VerdictBox detail={verdict.detail} kind={FIT_KIND[fit.verdict]} title={verdict.title} />
    </article>
  );
}

/** Each plan's typical and busiest week, how long it blocks you, the weeks and sessions it cuts short, and its verdict. */
export function PlanFitCards({ current, fits, input }: { current: PlanFit; fits: readonly PlanFit[]; input: PlanFitInput }) {
  return (
    <CardGrid>
      {fits.map(fit => (
        <Cell key={fit.plan} span={4}>
          <PlanCard fit={fit} input={input} isCurrent={fit.plan === current.plan} />
        </Cell>
      ))}
    </CardGrid>
  );
}
