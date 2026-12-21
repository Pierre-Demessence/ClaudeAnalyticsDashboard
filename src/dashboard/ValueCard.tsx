import type { PlanCost } from '@/core/planCost';
import type { LoadedView } from '@/dashboard/history';

import { PLAN_LABELS } from '@/core/plans';
import { ratioText, usageDays } from '@/dashboard/costsData';
import { formatUsd, formatUsdShort } from '@/dashboard/format';
import { Tile } from '@/dashboard/Tile';
import { InfoTip } from '@/dashboard/Tip';
import '@/dashboard/valueCard.css';

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`);

/** One line per plan: "Max: 44 days × $3.30 ≈ $145.05", since a day's price is rounded to cents. */
const byPlanText = ({ byPlan }: PlanCost) => byPlan.map(({ cost, days: count, plan }) => `${PLAN_LABELS[plan]}: ${days(count)} × ${formatUsd(cost / count)} ≈ ${formatUsd(cost)}`).join('\n');

/** The days the plan's cost covers: of one plan by its name, across a change with each plan's part behind the icon. */
function PlanDays({ planCost }: { planCost: PlanCost }) {
  if (planCost.plan)
    return `${days(planCost.days)} of ${PLAN_LABELS[planCost.plan]}`;
  return (
    <span className="value-days">
      {days(planCost.days)}
      <InfoTip label="About the plan cost">{byPlanText(planCost)}</InfoTip>
    </span>
  );
}

/** The period's usage at API prices against what the plan cost for its days; the API value alone when it cost nothing. */
export function ValueCard({ view }: { view: LoadedView }) {
  const { breakdown: { total }, planCost } = view.history;
  const usage = usageDays(view.range, view.ctx);
  return (
    <section className="card value-card">
      <div className="card-head">
        <h2>Value for the price</h2>
        <InfoTip label="About value for the price">What your usage would cost at API prices, against what your plan cost for the same days.</InfoTip>
      </div>
      <div className="value-figures">
        <Tile foot={usage > 0 ? `${formatUsdShort(total.cost / usage)} a day` : undefined} label="API value" value={formatUsdShort(total.cost)} />
        {planCost.cost > 0 && <Tile foot={<PlanDays planCost={planCost} />} label="Plan" value={`≈ ${formatUsdShort(planCost.cost)}`} />}
        {planCost.ratio !== undefined && <Tile className="value-total" foot="at API prices" label="Value" value={ratioText(planCost.ratio)} />}
      </div>
    </section>
  );
}
