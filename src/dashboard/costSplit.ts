import type { Series } from '@/dashboard/models';

import { familyOf } from '@/core/family';
import { SERIES } from '@/dashboard/models';

export const percentOf = (part: number, whole: number) => (whole > 0 ? part / whole * 100 : 0);

/** Cost per model family, in the families' fixed order. */
export function familySplit(byModel: Record<string, number>): { cost: number; series: Series }[] {
  const costs = new Map<string, number>();
  for (const [model, cost] of Object.entries(byModel))
    costs.set(familyOf(model), (costs.get(familyOf(model)) ?? 0) + cost);
  return SERIES.filter(s => (costs.get(s.family) ?? 0) > 0).map(series => ({ cost: costs.get(series.family)!, series }));
}
