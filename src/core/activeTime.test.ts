// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { activeByFamily, familyPaces } from './activeTime.ts';
import { HOUR_MS } from './calibration.ts';

const MINUTE_MS = 60_000;
const START = Date.parse('2026-10-01T10:00:00Z');

/** 1M output tokens: $15 on Sonnet 4.6, $20 on Opus 5.5, $5 on Haiku 4.5. */
function record(minute: number, model = 'claude-sonnet-4-6', sessionId?: string): UsageRecord {
  return {
    cacheRead: 0,
    cacheWrite1h: 0,
    cacheWrite5m: 0,
    input: 0,
    key: `${model}${minute}`,
    model,
    output: 1_000_000,
    project: 'p',
    sessionId,
    ts: new Date(START + minute * MINUTE_MS).toISOString(),
  };
}

function subagent(minute: number, model: string, sessionId: string): UsageRecord {
  return { ...record(minute, model, sessionId), sidechain: true };
}

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-4-5';
const END = START + 24 * HOUR_MS;

describe('activeByFamily', () => {
  it('credits the gap before a message to that message\'s family', () => {
    const byFamily = activeByFamily([record(0), record(10, OPUS), record(20)], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 20 });
    expect(byFamily.get('sonnet')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 30 });
  });

  it('counts the cost of the first message without active time', () => {
    expect(activeByFamily([record(0)], START, END).get('sonnet')).toMatchObject({ activeMs: 0, cost: 15 });
  });

  it('leaves out gaps longer than the idle threshold', () => {
    const byFamily = activeByFamily([record(0), record(120, OPUS)], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 0, cost: 20 });
  });

  it('merges sessions on one timeline', () => {
    // Out of order, as parallel sessions write them.
    const byFamily = activeByFamily([record(10), record(0), record(5)], START, END);
    expect(byFamily.get('sonnet')!.activeMs).toBe(10 * MINUTE_MS);
  });

  it('ignores records outside the range', () => {
    const byFamily = activeByFamily([record(-30), record(0), record(10), record(70)], START, START + HOUR_MS);
    expect(byFamily.get('sonnet')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 30 });
  });

  it('remembers the latest model of each family', () => {
    const byFamily = activeByFamily([record(0, 'claude-opus-4-7'), record(5, OPUS)], START, END);
    expect(byFamily.get('opus')!.model).toBe(OPUS);
  });

  it('keeps the latest priced model when the newest one has no price', () => {
    const byFamily = activeByFamily([record(0, OPUS), record(5, 'claude-opus-4-5')], START, END);
    expect(byFamily.get('opus')!.model).toBe(OPUS);
  });

  it('costs an unpriced model at zero', () => {
    expect(activeByFamily([record(0, 'mystery-1'), record(5, 'mystery-1')], START, END).get('other')).toMatchObject({ activeMs: 5 * MINUTE_MS, cost: 0 });
  });

  it('credits a subagent\'s gaps, cost and tokens to its main thread\'s family', () => {
    const byFamily = activeByFamily([record(0, OPUS, 's1'), subagent(5, HAIKU, 's1'), subagent(10, HAIKU, 's1'), record(15, OPUS, 's1')], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 15 * MINUTE_MS, cost: 50, model: OPUS, tokens: 4_000_000 });
    expect(byFamily.has('haiku')).toBe(false);
  });

  it('keeps a long subagent run active while its main thread waits', () => {
    // The main thread is silent for 40 minutes; the subagent's messages keep the gaps short.
    const byFamily = activeByFamily([record(0, OPUS, 's1'), ...[10, 20, 30].map(m => subagent(m, HAIKU, 's1')), record(40, OPUS, 's1')], START, END);
    expect(byFamily.get('opus')!.activeMs).toBe(40 * MINUTE_MS);
  });

  it('follows the main thread of the subagent\'s own session', () => {
    const byFamily = activeByFamily([record(0, OPUS, 's1'), record(1, undefined, 's2'), subagent(5, HAIKU, 's1')], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 4 * MINUTE_MS, cost: 25 });
    expect(byFamily.get('sonnet')).toMatchObject({ activeMs: MINUTE_MS, cost: 15 });
  });

  it('gives a subagent before its session\'s first main message in range to that message\'s family', () => {
    const byFamily = activeByFamily([subagent(0, HAIKU, 's1'), subagent(5, HAIKU, 's1'), record(10, OPUS, 's1')], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 30, model: OPUS });
  });

  it('keeps a subagent\'s own family when its session has no main message in range', () => {
    expect(activeByFamily([subagent(0, HAIKU, 's1'), subagent(5, HAIKU, 's1')], START, END).get('haiku')).toMatchObject({ activeMs: 5 * MINUTE_MS, cost: 10 });
  });

  it('keeps a subagent without a session in its own family', () => {
    const byFamily = activeByFamily([record(0, OPUS, 's1'), { ...record(5, HAIKU), sidechain: true }], START, END);
    expect(byFamily.get('haiku')).toMatchObject({ activeMs: 5 * MINUTE_MS, cost: 5 });
  });

  it('follows the main thread when it switches model mid-session', () => {
    const byFamily = activeByFamily([record(0, OPUS, 's1'), subagent(5, HAIKU, 's1'), record(10, undefined, 's1'), subagent(15, HAIKU, 's1')], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 5 * MINUTE_MS, cost: 25 });
    expect(byFamily.get('sonnet')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 20 });
  });

  it('attributes subagents by time when records come out of order', () => {
    const byFamily = activeByFamily([subagent(15, HAIKU, 's1'), record(10, undefined, 's1'), subagent(5, HAIKU, 's1'), record(0, OPUS, 's1')], START, END);
    expect(byFamily.get('opus')).toMatchObject({ activeMs: 5 * MINUTE_MS, cost: 25 });
    expect(byFamily.get('sonnet')).toMatchObject({ activeMs: 10 * MINUTE_MS, cost: 20 });
  });
});

describe('familyPaces', () => {
  // 3 h of Sonnet every 10 minutes: $285 over 3 active hours = $95/h.
  const sonnet = Array.from({ length: 19 }, (_, i) => record(i * 10));
  // Then 20 minutes of Opus: too little to measure.
  const opus = [record(190, OPUS), record(200, OPUS)];
  const byFamily = (paces: ReturnType<typeof familyPaces>) => Object.fromEntries(paces.map(p => [p.family, p]));

  it('measures a family with enough active time', () => {
    const sonnetPace = byFamily(familyPaces([...sonnet, ...opus], START, END)).sonnet!;
    expect(sonnetPace.pace).toBeCloseTo(95);
    expect(sonnetPace.lowConfidence).toBeUndefined();
  });

  it('estimates a thin family from the pooled pace, the usual tokens re-priced on its model', () => {
    const opusPace = byFamily(familyPaces([...sonnet, ...opus], START, END)).opus!;
    // Pooled: $325 over 200 active minutes = $97.5/h. The same 21M output tokens cost $420 on Opus 5.5.
    expect(opusPace.pace).toBeCloseTo(97.5 * 420 / 325);
    expect(opusPace.lowConfidence).toBe(true);
  });

  it('re-prices every kind of token, not the output alone', () => {
    // Cache reads only: $0.30 per million on Sonnet 4.6, $0.25 on Fable 5.1, whose output costs over 3 times as much.
    const reads = (minute: number, model?: string): UsageRecord => ({ ...record(minute, model), cacheRead: 1_000_000, output: 0 });
    const fable = byFamily(familyPaces([...Array.from({ length: 19 }, (_, i) => reads(i * 10)), reads(190, 'claude-fable-5-1'), reads(200, 'claude-fable-5-1')], START, END)).fable!;
    // The 21M cache reads cost $5.25 on Fable 5.1, over 200 active minutes.
    expect(fable.pace).toBeCloseTo(5.25 / (200 / 60));
    expect(fable.lowConfidence).toBe(true);
  });

  it('gives a family seen once an estimate too', () => {
    const haiku = byFamily(familyPaces([...sonnet, record(500, HAIKU)], START, END)).haiku!;
    expect(haiku.lowConfidence).toBe(true);
    expect(haiku.pace).toBeGreaterThan(0);
  });

  it('lists only families present, none without active time or without a price', () => {
    expect(Object.keys(byFamily(familyPaces(sonnet, START, END)))).toEqual(['sonnet']);
    expect(familyPaces([], START, END)).toEqual([]);
    expect(familyPaces([record(0, 'mystery-1'), record(5, 'mystery-1')], START, END)).toEqual([]);
  });

  it('lists families in a fixed order', () => {
    const families = familyPaces([...sonnet, ...opus, record(500, HAIKU)], START, END).map(p => p.family);
    expect(families).toEqual(['opus', 'sonnet', 'haiku']);
  });
});
