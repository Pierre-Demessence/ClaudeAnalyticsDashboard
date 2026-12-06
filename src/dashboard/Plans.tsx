import { useState } from 'react';

import type { Plan } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { WhatIfState } from '@/dashboard/plansData';

import { alternativeTo, bestPlan, evaluatePlans, MIN_FIT_WEEKS } from '@/core/planFit';
import { BestPlanCard } from '@/dashboard/BestPlanCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { FitChart } from '@/dashboard/FitChart';
import { MultipliersCard } from '@/dashboard/MultipliersCard';
import { alternativeText, canCompare, heldBackText, pairOf } from '@/dashboard/plansData';
import { PlanTable } from '@/dashboard/PlanTable';
import { VerdictBox } from '@/dashboard/VerdictBox';
import { WhatIf } from '@/dashboard/WhatIf';
import '@/dashboard/plans.css';

function NotEnoughHistory({ weeks }: { weeks: number }) {
  return (
    <section className="card">
      <h2>Not enough history yet</h2>
      <VerdictBox detail={`You have ${weeks}. Weeks count once they have a plan-limit reading or a calibrated estimate.`} kind="info" title={`Plan comparison needs ${MIN_FIT_WEEKS} completed weeks.`} />
      <div aria-label={`${weeks} of ${MIN_FIT_WEEKS} weeks collected`} className="fit-progress" role="img">
        {Array.from({ length: MIN_FIT_WEEKS }, (_, i) => <span className={i < weeks ? 'done' : undefined} key={i} />)}
      </div>
      <span className="card-subtitle">{`${weeks} of ${MIN_FIT_WEEKS} weeks`}</span>
    </section>
  );
}

interface Props {
  /** On a phone the what-if tops the content and the plans are stacked rows; otherwise the title row holds the what-if. */
  phone?: boolean;
  summary: Summary;
  whatIf: WhatIfState;
  onWhatIfChange: (whatIf: WhatIfState) => void;
}

export function Plans({ onWhatIfChange, phone, summary, whatIf }: Props) {
  const { multipliers, plan, planFit, timeZone } = summary;
  // The chart opens on the recommended plan until another is picked.
  const [pickedPlan, setPickedPlan] = useState<Plan>();
  const share = Number(whatIf.share);
  const pair = pairOf(whatIf);

  if (!canCompare(planFit))
    return <NotEnoughHistory weeks={planFit.weeks.length} />;

  const fits = evaluatePlans(planFit, share, pair);
  const best = bestPlan(fits);
  const current = fits.find(fit => fit.plan === plan)!;
  const alternative = alternativeTo(fits, best);
  return (
    <>
      {phone && <WhatIf input={planFit} onChange={onWhatIfChange} value={whatIf} />}
      <CardGrid>
        <Cell span={12}>
          <BestPlanCard alternative={alternative && alternativeText(best, alternative)} best={best} current={current} heldBack={heldBackText(best, planFit, share, pair)} input={planFit} />
        </Cell>
        <Cell span={12}>
          <PlanTable current={current} fits={fits} input={planFit} phone={phone} recommended={best} />
        </Cell>
      </CardGrid>
      <CardGrid>
        <Cell span={8}>
          <FitChart input={planFit} onPlanChange={setPickedPlan} pair={pair} plan={pickedPlan ?? best.plan} share={share} timeZone={timeZone} />
        </Cell>
        <Cell span={4}>
          <MultipliersCard multipliers={multipliers} />
        </Cell>
      </CardGrid>
    </>
  );
}
