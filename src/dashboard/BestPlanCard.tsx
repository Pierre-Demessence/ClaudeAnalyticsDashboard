import type { PlanFit, PlanFitInput } from '@/core/planFit';
import type { SwitchAction } from '@/dashboard/plansData';

import { PLAN_LABELS } from '@/core/plans';
import { cardVerdict, FIT_KIND, switchText } from '@/dashboard/plansData';
import { VerdictIcon } from '@/dashboard/VerdictBox';
import '@/dashboard/plans.css';

interface Props {
  /** The dearer plan that does not block you, from `alternativeText`. */
  alternative?: string;
  best: PlanFit;
  current: PlanFit;
  /** Why the numbers may be a minimum, from `heldBackText`. */
  heldBack?: string;
  input: PlanFitInput;
}

/** "Saves $80 / month", with the amount in bold: it is the figure the switch is about. Empty when the best plan is the current one, and still there: on a phone it keeps its own line. */
function Action({ action }: { action?: SwitchAction }) {
  return (
    <span className="fit-action">
      {action && (
        <>
          {action.before}
          <strong>{action.amount}</strong>
          {action.after}
        </>
      )}
    </span>
  );
}

/**
 * The plan that fits the last weeks best, what switching to it does to the bill, how long it blocks you and, when that
 * is an hour a month or more, the dearer plan that does not. Each line keeps its place when empty, so the card keeps its
 * height whatever the what-if says.
 */
export function BestPlanCard({ alternative, best, current, heldBack, input }: Props) {
  const verdict = cardVerdict(best);
  const { action, tag } = switchText(best, current);
  return (
    <section className="card fit-best">
      <div className="card-head">
        <h2>{`Best plan for your last ${input.weeks.length} weeks`}</h2>
      </div>
      <div className="fit-best-name">
        <strong>{PLAN_LABELS[best.plan]}</strong>
        <span className="fit-tag">{tag}</span>
        <span className="card-head-spacer" />
        <Action action={action} />
      </div>
      <p className="fit-line fit-slot">
        <VerdictIcon kind={FIT_KIND[best.verdict]} />
        <span>{`${verdict.title} ${verdict.detail}`}</span>
      </p>
      <p className="fit-alt fit-slot">{alternative}</p>
      <p className="fit-held fit-slot">{heldBack}</p>
    </section>
  );
}
