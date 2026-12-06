import type { PlanFit, PlanFitInput } from '@/core/planFit';
import type { SwitchAction } from '@/dashboard/plansData';

import { PLAN_LABELS } from '@/core/plans';
import { cardVerdict, FIT_KIND, shareText, switchText } from '@/dashboard/plansData';
import { VerdictBox } from '@/dashboard/VerdictBox';
import '@/dashboard/plans.css';

interface Props {
  /** The dearer plan that does not block you, from `alternativeText`. */
  alternative?: string;
  best: PlanFit;
  current: PlanFit;
  /** Why the numbers may be a minimum, from `heldBackText`. */
  heldBack?: string;
  input: PlanFitInput;
  /** Share of Opus work moved to Sonnet; the card says so when above 0. */
  share: number;
}

/** "Saves $80 / month", with the amount in bold: it is the figure the switch is about. */
function Action({ action: { after, amount, before } }: { action: SwitchAction }) {
  return (
    <span className="fit-action">
      {before}
      <strong>{amount}</strong>
      {after}
    </span>
  );
}

/** The plan that fits the last weeks best, what switching to it does to the bill, how long it blocks you and, when that is an hour a month or more, the dearer plan that does not. */
export function BestPlanCard({ alternative, best, current, heldBack, input, share }: Props) {
  const verdict = cardVerdict(best);
  const { action, tag } = switchText(best, current);
  return (
    <section className="card fit-best">
      <div className="card-head">
        <h2>{`Best plan for your last ${input.weeks.length} weeks`}</h2>
        {share > 0 && <span className="fit-tag fit-scenario">{shareText(share)}</span>}
      </div>
      <div className="fit-best-name">
        <strong>{PLAN_LABELS[best.plan]}</strong>
        <span className="fit-tag">{tag}</span>
        <span className="card-head-spacer" />
        {action && <Action action={action} />}
      </div>
      <VerdictBox detail={verdict.detail} kind={FIT_KIND[best.verdict]} title={verdict.title} />
      {alternative && <p className="note">{alternative}</p>}
      {heldBack && <p className="note">{heldBack}</p>}
    </section>
  );
}
