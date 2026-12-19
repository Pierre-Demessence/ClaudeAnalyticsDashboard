import type { PlanCost } from '@/core/planCost';
import type { Summary } from '@/dashboard/api';
import type { HistoryView, LoadedView } from '@/dashboard/history';

import { PLAN_LABELS } from '@/core/plans';
import { CardGrid, Cell } from '@/dashboard/CardGrid';
import { ratioText, usageDays } from '@/dashboard/costsData';
import { formatDollars, formatInteger, formatLimitPercent, formatUsd } from '@/dashboard/format';
import { OutputCard } from '@/dashboard/OutputCards';
import { RangeFrame } from '@/dashboard/RangePicker';
import { SpendCard } from '@/dashboard/SpendCard';
import { Tile } from '@/dashboard/Tile';
import { UsageChart } from '@/dashboard/UsageChart';
import '@/dashboard/tokens.css';

/** Whether the range is the current weekly window, the one the weekly limit's % belongs to. */
const isCurrentWeek = ({ choice }: LoadedView) => (choice.kind === 'preset' && choice.preset === 'week' && choice.back === 0);

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`);

/** One line per plan: "Max: 44 days × $3.30 = $145.05". */
const byPlanText = ({ byPlan }: PlanCost) => byPlan.map(({ cost, days: count, plan }) => `${PLAN_LABELS[plan]}: ${days(count)} × ${formatUsd(cost / count)} = ${formatUsd(cost)}`).join('\n');

/** The period's API value, what the plan cost for its days, what the usage was worth against that, and the conversations. */
function CostTiles({ summary, view }: { summary: Summary; view: LoadedView }) {
  const { breakdown: { total }, planCost } = view.history;
  const current = summary.current;
  const weeklyPercent = isCurrentWeek(view) && current ? current.estimatedNow ?? current.weekly : undefined;
  const usage = usageDays(view.range, view.ctx);
  let valueFoot: string | undefined;
  if (weeklyPercent !== undefined)
    valueFoot = `${current?.estimatedNow !== undefined ? '≈ ' : ''}${formatLimitPercent(weeklyPercent)} of the weekly limit`;
  else if (usage > 0)
    valueFoot = `${formatDollars(total.cost / usage)} a day`;

  return (
    <section aria-label="Costs summary" className="card">
      <div className="tile-grid tile-row">
        <Tile foot={valueFoot} label="API value" value={formatDollars(total.cost)} />
        {planCost.cost > 0 && (
          <Tile foot={planCost.plan ? `${days(planCost.days)} of ${PLAN_LABELS[planCost.plan]}` : days(planCost.days)} hint={byPlanText(planCost)} label="Subscription cost" value={`≈ ${formatDollars(planCost.cost)}`} />
        )}
        {planCost.ratio !== undefined && <Tile foot="API value ÷ subscription cost" label="Value for the price" value={ratioText(planCost.ratio)} />}
        <Tile foot={`${formatInteger(total.messages)} messages`} label="Conversations" value={formatInteger(total.conversations)} />
      </div>
    </section>
  );
}

/** What the period used: the figures, the daily chart, where the output goes and who spends it. */
export function Tokens({ summary, view }: { summary: Summary; view: HistoryView }) {
  return (
    <RangeFrame view={view}>
      {(loaded) => {
        const { breakdown } = loaded.history;
        return breakdown.total.messages === 0
          ? <p className="empty">No usage in this period.</p>
          : (
              <>
                <CostTiles summary={summary} view={loaded} />
                <CardGrid>
                  <Cell span={12}>
                    <UsageChart view={loaded} />
                  </Cell>
                </CardGrid>
                <CardGrid>
                  <Cell span={6}>
                    <OutputCard output={breakdown.output} thinkingShare={breakdown.thinkingShare} />
                  </Cell>
                  <Cell span={6}>
                    <SpendCard breakdown={breakdown} />
                  </Cell>
                </CardGrid>
              </>
            );
      }}
    </RangeFrame>
  );
}
