import type { Breakdown } from '@/core/breakdown';
import type { Range, RangeContext } from '@/core/range';

import { rangeDays } from '@/core/range';

/** Whether every row shows the same value in a column: the column tells nothing apart, so the table leaves it out. */
export const isUniform = (values: readonly string[]) => values.length > 1 && values.every(value => value === values[0]);

/** "22×": how many times the plan's price the usage was worth, with one decimal under 10. */
export const ratioText = (ratio: number) => `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}×`;

/** The days of the range that can hold usage: from the first message to now. 0 for none. */
export function usageDays(range: Range | undefined, ctx: Pick<RangeContext, 'firstMessage' | 'now'>): number {
  if (!range)
    return 0;
  const from = Math.max(range.from, ctx.firstMessage ?? range.from);
  const to = Math.min(range.to, ctx.now);
  return to > from ? rangeDays({ from, to }) : 0;
}

export interface SkillRow {
  name: string;
  cost: number;
  /** Output tokens only; the cost covers input and cache too. */
  output: number;
  /** Drawn as a bar scaled to the largest skill; "No skill" is most of the cost and would shrink every other bar. */
  scaled: boolean;
  /** The rows that come last, in a lighter ink: the skills beyond the largest and the cost under no skill. */
  muted: boolean;
}

/** The skills, largest first, then the rest grouped, then the cost under no skill. */
export function skillRows({ noSkill, otherSkills, skills }: Pick<Breakdown, 'noSkill' | 'otherSkills' | 'skills'>): SkillRow[] {
  return [
    ...skills.map(skill => ({ ...skill, muted: false, scaled: true })),
    ...(otherSkills.count > 0 ? [{ name: `Other skills (${otherSkills.count})`, cost: otherSkills.cost, muted: true, output: otherSkills.output, scaled: true }] : []),
    { name: 'No skill', cost: noSkill.cost, muted: true, output: noSkill.output, scaled: false },
  ];
}
