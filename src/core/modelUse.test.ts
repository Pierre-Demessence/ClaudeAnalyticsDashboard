// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';
import type { UsageFilter } from './usageQuery.ts';

import { DAY_MS } from './calibration.ts';
import { modelRatios } from './modelRatio.ts';
import { buildModelUse } from './modelUse.ts';
import { messageCost } from './pricing.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { createRecordIndex } from './recordIndex.ts';
import { projectKey, UNKNOWN_AGENT } from './usageQuery.ts';

const MINUTE_MS = 60_000;
const START = Date.parse('2026-10-05T10:00:00Z');
const RANGE = { from: START, to: START + 30 * DAY_MS };

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-6';
const HAIKU = 'claude-haiku-4-5-20251001';

/** A call `minute` minutes into the range: 1,000 input tokens of Opus unless said otherwise. */
function rec(minute: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(START + minute * MINUTE_MS).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: '/work/app', format: QUALITY_FORMAT, input: 1000, key: `${ts}${extra.model}${extra.agentId}`, model: OPUS, output: 0, project: 'p', sessionId: 's1', ts, ...extra };
}

const agent = (minute: number, agentId: string, extra: Partial<UsageRecord> = {}) => rec(minute, { agentId, agentType: 'Explore', sidechain: true, ...extra });

const modelUseOf = (records: UsageRecord[], filter?: UsageFilter, range = RANGE) => buildModelUse(createRecordIndex(records), range, 'UTC', filter);
const modelsOf = (records: UsageRecord[], filter?: UsageFilter, range = RANGE) => Object.fromEntries(modelUseOf(records, filter, range).models.map(model => [model.model, model]));

describe('buildModelUse', () => {
  it('sums each model\'s calls, tokens, cost and first and last call', () => {
    const records = [
      rec(0, { cacheRead: 5, cacheWrite1h: 3, cacheWrite5m: 2, output: 40 }),
      agent(5, 'a1'),
      rec(9, { format: undefined }),
      rec(12, { model: SONNET }),
    ];
    const models = modelsOf(records);
    expect(Object.keys(models)).toHaveLength(2);
    expect(models[OPUS]).toMatchObject({ calls: 3, firstCall: START, lastCall: START + 9 * MINUTE_MS, subagentCalls: 1, tokens: 3050, uncovered: 1 });
    expect(models[SONNET]).toMatchObject({ calls: 1, subagentCalls: 0, tokens: 1000, uncovered: 0 });
    const costs = (model: string) => records.filter(record => record.model === model).reduce((sum, record) => sum + messageCost(record).cost, 0);
    expect(models[OPUS]!.cost).toBeCloseTo(costs(OPUS), 10);
    expect(models[SONNET]!.cost).toBeCloseTo(costs(SONNET), 10);
    expect(costs(OPUS)).toBeGreaterThan(costs(SONNET));
  });

  it('counts a turn on two models for the model of its first call alone', () => {
    const records = [
      rec(0, { model: SONNET, promptId: 'p1' }),
      rec(1, { promptId: 'p1' }),
      rec(2, { promptId: 'p1' }),
      rec(3, { promptId: 'p2' }),
    ];
    const models = modelsOf(records);
    expect(models[SONNET]!.prompts).toBe(1);
    expect(models[OPUS]!.prompts).toBe(1);
  });

  it('counts no prompt for a subagent\'s call, a turn Claude Code started or a call without a turn', () => {
    const records = [
      agent(0, 'a1', { model: HAIKU, promptId: 'p1' }),
      rec(1, { promptId: 'p1' }),
      rec(2, { auto: true, model: SONNET, promptId: 'p2' }),
      rec(3, { model: SONNET }),
    ];
    const models = modelsOf(records);
    expect(models[OPUS]!.prompts).toBe(1);
    expect(models[HAIKU]!.prompts).toBe(0);
    expect(models[SONNET]!.prompts).toBe(0);
  });

  it('counts a subagent for the model of its own first call', () => {
    const records = [
      rec(0, { promptId: 'p1' }),
      agent(1, 'a1', { model: SONNET }),
      agent(2, 'a1', { model: HAIKU }),
      agent(3, 'a2', { model: HAIKU }),
      // Read before subagents had ids.
      rec(4, { sidechain: true }),
    ];
    const models = modelsOf(records);
    expect(models[SONNET]).toMatchObject({ subagentCalls: 1, subagents: 1 });
    expect(models[HAIKU]).toMatchObject({ subagentCalls: 2, subagents: 1 });
    expect(models[OPUS]).toMatchObject({ subagentCalls: 1, subagents: 0 });
  });

  it('splits each type\'s subagents by family, the most launched first, and totals them all', () => {
    const records = [
      agent(0, 'a1', { agentType: 'general-purpose', model: SONNET }),
      agent(1, 'a2', { model: HAIKU }),
      agent(2, 'a3', { model: SONNET }),
      agent(3, 'a4', { model: 'claude-sonnet-5-5' }),
      agent(4, 'a5', { agentType: undefined }),
      agent(5, 'a2', { model: HAIKU }),
    ];
    const { models, types } = modelUseOf(records);
    expect(types).toEqual([
      { families: { haiku: 1, sonnet: 2 }, type: 'Explore' },
      { families: { opus: 1 }, type: UNKNOWN_AGENT },
      { families: { sonnet: 1 }, type: 'general-purpose' },
    ]);
    expect(models.reduce((sum, model) => sum + model.subagents, 0)).toBe(5);
  });

  it('counts the first call in the range of a prompt and of a subagent the range cuts', () => {
    const records = [
      rec(0, { model: SONNET, promptId: 'p1' }),
      agent(1, 'a1', { model: HAIKU }),
      rec(10, { promptId: 'p1' }),
      agent(11, 'a1'),
    ];
    const whole = modelsOf(records);
    expect(whole[SONNET]!.prompts).toBe(1);
    expect(whole[HAIKU]!.subagents).toBe(1);
    const cut = modelsOf(records, undefined, { from: START + 5 * MINUTE_MS, to: RANGE.to });
    expect(Object.keys(cut)).toEqual([OPUS]);
    expect(cut[OPUS]).toMatchObject({ prompts: 1, subagents: 1 });
  });

  it('keeps to the calls the filter matches', () => {
    const records = [
      rec(0, { model: SONNET, promptId: 'p1' }),
      agent(1, 'a1', { model: HAIKU }),
      rec(2, { cwd: '/work/other', promptId: 'p2', sessionId: 's2' }),
      agent(3, 'a2', { agentType: 'Plan', cwd: '/work/other', sessionId: 's2' }),
    ];
    const { models, types } = modelUseOf(records, { projects: [projectKey('/work/other')] });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ calls: 2, model: OPUS, prompts: 1, subagents: 1 });
    expect(types).toEqual([{ families: { opus: 1 }, type: 'Plan' }]);
  });

  it('is empty without a call', () => {
    expect(modelUseOf([rec(0)], { projects: ['nothing'] })).toEqual({ models: [], ratios: [], types: [] });
  });

  describe('ratios', () => {
    /** An hour of calls every 10 minutes from `minute`, in a conversation of its own. */
    const hour = (minute: number, model: string, extra: Partial<UsageRecord> = {}) => Array.from({ length: 7 }, (_, i) => rec(minute + i * 10, { input: 0, model, output: 1_000_000, sessionId: `${model}${extra.cwd}`, ...extra }));
    /** Opus and Sonnet on each of 5 days, then a 6th with far more Opus output in another project. */
    const records = [
      ...[0, 1, 2, 3, 4].flatMap(day => [...hour(day * 1440, SONNET), ...hour(day * 1440 + 120, OPUS)]),
      ...hour(5 * 1440, SONNET, { cwd: '/work/other' }),
      ...hour(5 * 1440 + 120, OPUS, { cwd: '/work/other', output: 9_000_000 }),
    ];

    it('are `modelRatios` of the calls over the range', () => {
      const { ratios } = modelUseOf(records);
      expect(ratios).toHaveLength(1);
      expect(ratios).toEqual(modelRatios(records, RANGE.from, RANGE.to, 'UTC'));
    });

    it('are `modelRatios` of the filtered calls alone', () => {
      const app = records.filter(record => record.cwd === '/work/app');
      const { ratios } = modelUseOf(records, { projects: [projectKey('/work/app')] });
      expect(ratios).toEqual(modelRatios(app, RANGE.from, RANGE.to, 'UTC'));
      expect(ratios).not.toEqual(modelUseOf(records).ratios);
    });
  });
});
