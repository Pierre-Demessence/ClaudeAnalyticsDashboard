// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { FamilyActiveLeft } from './activePace.ts';
import type { FamilyPace } from './activeTime.ts';
import type { Family } from './family.ts';
import type { UsageRecord } from './types.ts';

import { activeHourlyPace, activeLeftByFamily, activeTimeLeft, capsNow } from './activePace.ts';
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

  describe('with a weekly cap on one model', () => {
    const withFable: FamilyPace[] = [...paces, { activeMs: HOUR_MS, family: 'fable', pace: 10 }];
    const fable = (left: FamilyActiveLeft[]) => left.find(f => f.family === 'fable');

    it('ends at the cap when it runs out before the limit, and says so', () => {
      // Week: 50 % left at 2 %/$ is $25, 2.5 hours. Cap: 20 % of a half-week cap left is 10 % of the week, $5, 30 minutes.
      const left = activeLeftByFamily({ caps: [{ allowance: 50, model: 'Fable', percent: 80 }], k: 2, paces: withFable, used: 50 });
      expect(fable(left)).toEqual({ cap: true, family: 'fable', ms: 0.5 * HOUR_MS });
    });

    it('keeps the limit when it runs out first', () => {
      // Week: 10 % left, 30 minutes. Cap: 40 % of the week left, 2 hours.
      const left = activeLeftByFamily({ caps: [{ allowance: 50, model: 'Fable', percent: 20 }], k: 2, paces: withFable, used: 90 });
      expect(fable(left)).toEqual({ family: 'fable', ms: 0.5 * HOUR_MS });
    });

    it('applies the cap to its own model only, matching its display name', () => {
      const left = activeLeftByFamily({ caps: [{ allowance: 50, model: 'FABLE', percent: 80 }], k: 2, paces: withFable, used: 50 });
      expect(fable(left)).toHaveProperty('cap', true);
      expect(left.find(f => f.family === 'opus')).toEqual({ family: 'opus', ms: 2.5 * HOUR_MS });
    });

    it('lasts when the cap holds until the reset', () => {
      const left = activeLeftByFamily({ caps: [{ allowance: 50, model: 'Fable', percent: 80 }], k: 2, paces: withFable, until: 0.25 * HOUR_MS, used: 50 });
      expect(fable(left)).toEqual({ family: 'fable', lasts: true, ms: 0.25 * HOUR_MS });
    });

    it('leaves no time on a full cap, even without its size', () => {
      expect(fable(activeLeftByFamily({ caps: [{ model: 'Fable', percent: 100 }], k: 2, paces: withFable, used: 50 }))).toEqual({ cap: true, family: 'fable', ms: 0 });
    });

    it('ignores a cap of unknown size that is not full', () => {
      expect(fable(activeLeftByFamily({ caps: [{ model: 'Fable', percent: 80 }], k: 2, paces: withFable, used: 50 }))).toEqual({ family: 'fable', ms: 2.5 * HOUR_MS });
    });

    it('is empty without a calibration, cap or not', () => {
      expect(activeLeftByFamily({ caps: [{ allowance: 50, model: 'Fable', percent: 100 }], k: undefined, paces: withFable, used: 50 })).toEqual([]);
    });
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

  describe('while a usage offer runs', () => {
    const offers = [{ from: START - HOUR_MS, multiplier: 2, to: START + HOUR_MS }];

    it('counts the time before its end at half and the rest in full', () => {
      // 2 hours at the normal rate: the offer's last hour takes half of one, the other 1.5 follow.
      expect(activeTimeLeft({ k: 2, now: START, offers, pace: 5, used: 80 })).toBe(2.5 * HOUR_MS);
      // Half an hour at the normal rate ends inside it.
      expect(activeTimeLeft({ k: 2, now: START, offers, pace: 5, used: 95 })).toBe(HOUR_MS);
      expect(activeTimeLeft({ k: 2, now: START + HOUR_MS, offers, pace: 5, used: 80 })).toBe(2 * HOUR_MS);
    });

    it('still stops at the reset', () => {
      expect(activeTimeLeft({ k: 2, now: START, offers, pace: 5, until: 2.25 * HOUR_MS, used: 80 })).toBe(2.25 * HOUR_MS);
    });

    it('counts it for each family and for a model cap', () => {
      const paces: FamilyPace[] = [{ activeMs: HOUR_MS, family: 'opus', pace: 5 }, { activeMs: HOUR_MS, family: 'fable', pace: 5 }];
      // The cap has 10 % of the week left: an hour at the normal rate.
      const left = activeLeftByFamily({ caps: [{ allowance: 50, model: 'Fable', percent: 80 }], k: 2, now: START, offers, paces, until: 2.25 * HOUR_MS, used: 80 });
      expect(left).toContainEqual({ family: 'opus', lasts: true, ms: 2.25 * HOUR_MS });
      expect(left).toContainEqual({ cap: true, family: 'fable', ms: 1.5 * HOUR_MS });
    });
  });

  it('is undefined at the limit or without a calibration or pace', () => {
    expect(activeTimeLeft({ k: 2, pace: 5, used: 100 })).toBeUndefined();
    expect(activeTimeLeft({ k: undefined, pace: 5, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 2, pace: undefined, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 0, pace: 5, used: 50 })).toBeUndefined();
    expect(activeTimeLeft({ k: 2, pace: 0, used: 50 })).toBeUndefined();
  });
});

describe('capsNow', () => {
  const since = new Map<Family, { cost: number }>([['fable', { cost: 5 }], ['opus', { cost: 50 }]]);

  it('adds the use of its model since the reading to each cap', () => {
    // $5 at 2 %/$ is 10 % of the week, a fifth of a half-week cap.
    expect(capsNow([{ allowance: 50, model: 'Fable', percent: 60 }], since, 2)).toEqual([{ allowance: 50, model: 'Fable', percent: 80 }]);
  });

  it('stops at a full cap', () => {
    expect(capsNow([{ allowance: 50, model: 'Fable', percent: 95 }], since, 2)[0]!.percent).toBe(100);
  });

  it('leaves a cap of unknown size or without use since as read', () => {
    const caps = [{ model: 'Fable', percent: 60 }, { allowance: 50, model: 'Haiku', percent: 10 }];
    expect(capsNow(caps, since, 2)).toEqual(caps);
  });
});
