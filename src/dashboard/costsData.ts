import type { Breakdown, ProjectCost } from '@/core/breakdown';
import type { Range, RangeContext } from '@/core/range';

import { rangeDays } from '@/core/range';

/** Whether every row shows the same value in a column: the column tells nothing apart, so the table leaves it out. */
export const isUniform = (values: readonly string[]) => values.length > 1 && values.every(value => value === values[0]);

/** "22×": how many times the plan's price the usage was worth, with one decimal under 10. */
export const ratioText = (ratio: number) => `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}×`;

/** The days of the range that can hold usage: from the first message to now. 0 for none. */
export function usageDays(range: Range, ctx: Pick<RangeContext, 'firstMessage' | 'now'>): number {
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

/** A row under an opened project; its name is unique there, since a git branch name holds no space. */
export interface BranchRow {
  name: string;
  /** Absent for the grouped rest and the cost under no branch: they draw no bar. */
  byModel?: Record<string, number>;
  cost: number;
  /** The rows that come last, in a lighter ink. */
  muted: boolean;
}

/** A project's branches, largest first, then the rest grouped, then the cost under no branch. */
export function branchRows({ branches, noBranch, otherBranches }: Pick<ProjectCost, 'branches' | 'noBranch' | 'otherBranches'>): BranchRow[] {
  return [
    ...branches.map(branch => ({ name: branch.branch, byModel: branch.byModel, cost: branch.cost, muted: false })),
    ...(otherBranches.count > 0 ? [{ name: `Other branches (${otherBranches.count})`, cost: otherBranches.cost, muted: true }] : []),
    ...(noBranch.cost > 0 ? [{ name: 'No branch', cost: noBranch.cost, muted: true }] : []),
  ];
}

/** The skills, largest first, then the rest grouped, then the cost under no skill. */
export function skillRows({ noSkill, otherSkills, skills }: Pick<Breakdown, 'noSkill' | 'otherSkills' | 'skills'>): SkillRow[] {
  return [
    ...skills.map(skill => ({ ...skill, muted: false, scaled: true })),
    ...(otherSkills.count > 0 ? [{ name: `Other skills (${otherSkills.count})`, cost: otherSkills.cost, muted: true, output: otherSkills.output, scaled: true }] : []),
    { name: 'No skill', cost: noSkill.cost, muted: true, output: noSkill.output, scaled: false },
  ];
}
