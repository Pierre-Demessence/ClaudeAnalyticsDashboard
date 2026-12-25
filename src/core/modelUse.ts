/**
 * What each model was used for over a range, under the filters. A prompt or a subagent counts for the model of its
 * first call, which no measure of a usage query says: those count a turn in the row of each of its models. Costs are
 * API-equivalent USD.
 */
import type { Family } from './family.ts';
import type { ModelRatio } from './modelRatio.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { UsageRecord } from './types.ts';
import type { UsageFilter } from './usageQuery.ts';

import { familyOf } from './family.ts';
import { modelRatios } from './modelRatio.ts';
import { hasQualityFields, userPrompt } from './quality.ts';
import { callsIn, UNKNOWN_AGENT } from './usageQuery.ts';

/** One model id over the range. */
export interface ModelUsage {
  /** Every call, the subagents' included. */
  calls: number;
  cost: number;
  /** ms, as `lastCall`. */
  firstCall: number;
  lastCall: number;
  model: string;
  /** The prompts whose first call ran on it. */
  prompts: number;
  /** The subagents' calls among `calls`. */
  subagentCalls: number;
  /** The subagents whose first call ran on it. */
  subagents: number;
  /** Tokens of every kind. */
  tokens: number;
  /** Calls read without the quality fields, whose prompts are unknown. */
  uncovered: number;
}

/** The subagents launched of one type. */
export interface LaunchedType {
  /** How many ran on each family, that of their first call; a family without one is absent. */
  families: Partial<Record<Family, number>>;
  /** `UNKNOWN_AGENT` when it was not recorded. */
  type: string;
}

export interface ModelUse {
  /** By model id. */
  models: ModelUsage[];
  /** `modelRatios` of these calls over the range. */
  ratios: ModelRatio[];
  /** The most launched first, then by name. */
  types: LaunchedType[];
}

const launched = ({ families }: LaunchedType) => Object.values(families).reduce((sum, count) => sum + count, 0);

export function buildModelUse(index: RecordIndex, range: Range, timeZone: string, filter?: UsageFilter): ModelUse {
  const models = new Map<string, ModelUsage>();
  const types = new Map<string, LaunchedType>();
  // Those already counted, so that their first call decides.
  const prompts = new Set<string>();
  const subagents = new Set<string>();
  const records: UsageRecord[] = [];

  for (const i of callsIn(index, range, filter)) {
    const record = index.records[i]!;
    records.push(record);
    const ms = index.times[i]!;
    let usage = models.get(record.model);
    if (!usage) {
      usage = { calls: 0, cost: 0, firstCall: ms, lastCall: ms, model: record.model, prompts: 0, subagentCalls: 0, subagents: 0, tokens: 0, uncovered: 0 };
      models.set(record.model, usage);
    }
    usage.calls++;
    usage.cost += index.costs[i]!;
    usage.lastCall = ms;
    usage.tokens += record.input + record.output + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;
    if (!hasQualityFields(record))
      usage.uncovered++;

    const prompt = userPrompt(record);
    if (prompt && !prompts.has(prompt)) {
      prompts.add(prompt);
      usage.prompts++;
    }

    if (!record.sidechain)
      continue;
    usage.subagentCalls++;
    // A call read before subagents had ids says nothing of which one it is.
    if (!record.agentId || subagents.has(record.agentId))
      continue;
    subagents.add(record.agentId);
    usage.subagents++;
    const name = record.agentType ?? UNKNOWN_AGENT;
    let type = types.get(name);
    if (!type) {
      type = { families: {}, type: name };
      types.set(name, type);
    }
    const family = familyOf(record.model);
    type.families[family] = (type.families[family] ?? 0) + 1;
  }

  return {
    models: [...models.values()].sort((a, b) => a.model.localeCompare(b.model)),
    ratios: modelRatios(records, range.from, range.to, timeZone),
    types: [...types.values()].sort((a, b) => launched(b) - launched(a) || a.type.localeCompare(b.type)),
  };
}
