// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { FamilyPace } from './activeTime.ts';
import type { UsageRecord } from './types.ts';

import { activeHourlyPace, activeLeftByFamily, activeTimeLeft } from './activePace.ts';
import { HOUR_MS } from './calibration.ts';
import { messageCost } from './pricing.ts';

const MINUTE_MS = 60_000;
const START = Date.parse('2026-10-01T10:00:00Z');

function record(minute: number): UsageRecord {
  return {
    cacheRead: 0,
    cacheWrite1h: 0,
    cacheWrite5m: 0,
    input: 0,
    key: `m${minute}`,
    model: 'claude-sonnet-4-6',
    output: 1_000_000,
    project: 'p',
    ts: new Date(START + minute * MINUTE_MS).toISOString(),
  };
}

const COST = messageCost(record(0)).cost;

describe('activeHourlyPace', () => {
  it('uses a priced model', () => {
    expect(COST).toBe(15);
  });

  it('divides the cost by the time between messages', () => {
    // 3 messages over 25 minutes of active time; a gap of exactly the threshold still counts.
    const pace = activeHourlyPace([record(0), record(10), record(25)], START, START + HOUR_MS);
    expect(pace).toBeCloseTo(3 * COST / (25 / 60));
  });

  it('leaves out gaps longer than the idle threshold', () => {
    // 10 + 10 active minutes; the 2-hour gap is idle.
    const pace = activeHourlyPace([record(0), record(10), record(130), record(140)], START, START + 3 * HOUR_MS);
    expect(pace).toBeCloseTo(4 * COST / (20 / 60));
  });

  it('merges parallel sessions on one timeline', () => {
    const pace = activeHourlyPace([record(10), record(0), record(5)], START, START + HOUR_MS);
    expect(pace).toBeCloseTo(3 * COST / (10 / 60));
  });

  it('ignores records outside the range', () => {
    const pace = activeHourlyPace([record(-30), record(0), record(10), record(70)], START, START + HOUR_MS);
    expect(pace).toBeCloseTo(2 * COST / (10 / 60));
  });

  it('is undefined without active time', () => {
    expect(activeHourlyPace([], START, START + HOUR_MS)).toBeUndefined();
    expect(activeHourlyPace([record(0), record(120)], START, START + 3 * HOUR_MS)).toBeUndefined();
  });

  it('is undefined when every message is unpriced', () => {
    const unpriced = [record(0), record(10)].map(r => ({ ...r, model: 'unknown-model' }));
    expect(activeHourlyPace(unpriced, START, START + HOUR_MS)).toBeUndefined();
  });
});

describe('activeLeftByFamily', () => {
  const paces: FamilyPace[] = [
    { activeMs: HOUR_MS, family: 'opus', pace: 10 },
    { activeMs: 1, family: 'sonnet', lowConfidence: true, pace: 5 },
  ];

  it('turns each family pace into active time left', () => {
    // 20 % left at 2 %/$ is $10: 1 hour at $10/hour, 2 hours at $5/hour.
    const left = activeLeftByFamily({ k: 2, paces, used: 80 });
    expect(left).toHaveLength(2);
    expect(left).toContainEqual({ family: 'opus', ms: HOUR_MS });
    expect(left).toContainEqual({ family: 'sonnet', lowConfidence: true, ms: 2 * HOUR_MS });
  });

  it('stops at the reset, like the time left of the usual pace', () => {
    expect(activeLeftByFamily({ k: 2, paces, until: 1.5 * HOUR_MS, used: 80 })).toEqual([{ family: 'opus', ms: HOUR_MS }, { family: 'sonnet', lasts: true, lowConfidence: true, ms: 1.5 * HOUR_MS }]);
  });

  it('flags a family that lasts until the reset, and only then', () => {
    const left = activeLeftByFamily({ k: 2, paces, until: 2 * HOUR_MS, used: 80 });
    // Opus runs out after 1 hour; Sonnet's 2 hours reach the reset exactly.
    expect(left.find(f => f.family === 'opus')).not.toHaveProperty('lasts');
    expect(left.find(f => f.family === 'sonnet')).toHaveProperty('lasts', true);
    expect(activeLeftByFamily({ k: 2, paces, used: 80 }).some(f => f.lasts)).toBe(false);
    expect(activeLeftByFamily({ k: 2, paces, until: 0, used: 80 }).some(f => f.lasts)).toBe(false);
  });

  it('is empty at the limit or without a calibration', () => {
    expect(activeLeftByFamily({ k: 2, paces, used: 100 })).toEqual([]);
    expect(activeLeftByFamily({ k: undefined, paces, used: 50 })).toEqual([]);
  });
});

describe('activeTimeLeft', () => {
  it('turns the % left into active time at the given pace', () => {
    // 20 % left at 2 %/$ is $10; at $5/hour, 2 hours.
    expect(activeTimeLeft({ k: 2, pace: 5, used: 80 })).toBe(2 * HOUR_MS);
  });

  it('is never more than the time to the reset: the use after it is the next window\'s', () => {
    expect(activeTimeLeft({ k: 2, pace: 5, until: 30 * MINUTE_MS, used: 80 })).toBe(30 * MINUTE_MS);
    expect(activeTimeLeft({ k: 2, pace: 5, until: 3 * HOUR_MS, used: 80 })).toBe(2 * HOUR_MS);
  });

  it('is undefined at the limit or without a calibration or pace', () => {
    expect(activeTimeLeft({ k: 2, pace: 5, used: 100 })).toBeUndefined();
    expect(activeTimeLeft({ k: undefined, pace: 5, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 2, pace: undefined, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 0, pace: 5, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 2, pace: 0, used: 50 })).toBeUndefined();
  });
});
