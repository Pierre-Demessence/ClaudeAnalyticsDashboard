import { useState } from 'react';

import type { Plan } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { ShareKey } from '@/dashboard/plansData';

import { alternativeTo, bestPlan, evaluatePlans, MIN_FIT_WEEKS } from '@/core/planFit';
import { BestPlanCard } from '@/dashboard/BestPlanCard';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { FitChart } from '@/dashboard/FitChart';
import { MultipliersCard } from '@/dashboard/MultipliersCard';
import { PlanFitCards } from '@/dashboard/PlanFitCards';
import { alternativeText, canCompare, heldBackText } from '@/dashboard/plansData';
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
  /** On a phone the what-if toggle tops the content; otherwise the title row holds it. */
  phone?: boolean;
  shareKey: ShareKey;
  summary: Summary;
  onShareKeyChange: (key: ShareKey) => void;
}

export function Plans({ onShareKeyChange, phone, shareKey, summary }: Props) {
  const { multipliers, plan, planFit, timeZone } = summary;
  const [chartPlan, setChartPlan] = useState<Plan>(plan);
  const share = Number(shareKey);

  if (!canCompare(planFit))
    return <NotEnoughHistory weeks={planFit.weeks.length} />;

  const fits = evaluatePlans(planFit, share);
  const best = bestPlan(fits);
  const current = fits.find(fit => fit.plan === plan)!;
  const alternative = alternativeTo(fits, best);
  return (
    <>
      {phone && <WhatIf onChange={onShareKeyChange} value={shareKey} />}
      <CardGrid>
        <Cell span={12}>
          <BestPlanCard alternative={alternative && alternativeText(best, alternative)} best={best} current={current} heldBack={heldBackText(best, planFit, share)} input={planFit} share={share} />
        </Cell>
      </CardGrid>
      <PlanFitCards current={current} fits={fits} input={planFit} />
      <CardGrid>
        <Cell span={8}>
          <FitChart input={planFit} onPlanChange={setChartPlan} plan={chartPlan} share={share} timeZone={timeZone} />
        </Cell>
        <Cell span={4}>
          <MultipliersCard multipliers={multipliers} />
        </Cell>
      </CardGrid>
    </>
  );
}
