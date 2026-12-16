import type { BacktestScore, RatioScore, WarningScore } from './backtest.ts';

/**
 * Pooling the backtests of several people: each person counts the same, whatever their
 * number of samples, so one heavy user cannot hide how a formula does for the others.
 * A pooled score has the shape of one person's, so the same formatters print it.
 */

function mean(values: readonly number[]): number | undefined {
  return values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Groups the scores of every person by `keyOf`, in the order the groups first appear. */
function groupScores<T>(people: readonly (readonly T[])[], keyOf: (score: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const scores of people) {
    for (const score of scores) {
      const key = keyOf(score);
      groups.set(key, [...groups.get(key) ?? [], score]);
    }
  }
  return [...groups.values()];
}

/** Counts are summed; precision and recall are the mean over the people who have one. */
function poolWarnings(warnings: readonly WarningScore[]): WarningScore {
  const pooled: WarningScore = {
    falseNegatives: sum(warnings.map(w => w.falseNegatives)),
    falsePositives: sum(warnings.map(w => w.falsePositives)),
    truePositives: sum(warnings.map(w => w.truePositives)),
  };
  const precision = mean(warnings.flatMap(w => w.precision ?? []));
  const recall = mean(warnings.flatMap(w => w.recall ?? []));
  if (precision !== undefined)
    pooled.precision = precision;
  if (recall !== undefined)
    pooled.recall = recall;
  return pooled;
}

/** One score per window kind, method and lead, over the people who have it: errors, bias and shares are means, counts are sums. */
export function poolScores(people: readonly (readonly BacktestScore[])[]): BacktestScore[] {
  return groupScores(people, s => `${s.kind}|${s.method}|${s.lead}`).map(group => ({
    above: mean(group.map(s => s.above))!,
    below: mean(group.map(s => s.below))!,
    bias: mean(group.map(s => s.bias))!,
    coverage: mean(group.map(s => s.coverage))!,
    kind: group[0]!.kind,
    lead: group[0]!.lead,
    likely: poolWarnings(group.map(s => s.likely)),
    medianAbsError: mean(group.map(s => s.medianAbsError))!,
    method: group[0]!.method,
    samples: sum(group.map(s => s.samples)),
    tight: poolWarnings(group.map(s => s.tight)),
    windows: sum(group.map(s => s.windows)),
  }));
}

/** One ratio score per horizon, ratio and band, over the people who have it: errors and bias are means, counts are sums. */
export function poolRatioScores(people: readonly (readonly RatioScore[])[]): RatioScore[] {
  return groupScores(people, s => `${s.horizonMs}|${s.name}|${s.band}`).map(group => ({
    name: group[0]!.name,
    band: group[0]!.band,
    bias: mean(group.map(s => s.bias))!,
    horizonMs: group[0]!.horizonMs,
    medianAbsError: mean(group.map(s => s.medianAbsError))!,
    samples: sum(group.map(s => s.samples)),
    windows: sum(group.map(s => s.windows)),
  }));
}
