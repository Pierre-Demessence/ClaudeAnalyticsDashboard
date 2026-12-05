// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { CollectResult } from '../collector/collect.ts';
import type { Settings } from '../core/types.ts';

import { parseManualReading, parseSettingsUpdate, scheduleFullScans } from './api.ts';

const SETTINGS: Settings = { endpointEnabled: true, limitThreshold: 95, planHistory: [], throttleMinutes: 15, weekLimitThreshold: 98 };
const NOW = Date.parse('2026-10-02T10:00:00Z');

describe('parseSettingsUpdate', () => {
  it('accepts a plan history and the endpoint switch, sorted and normalised', () => {
    const next = parseSettingsUpdate({
      endpointEnabled: false,
      planHistory: [
        { from: '2026-11-01T00:00:00+01:00', plan: 'max5', source: 'manual' },
        { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      ],
    }, SETTINGS);
    expect(next.endpointEnabled).toBe(false);
    expect(next.planHistory.map(p => p.from)).toEqual(['2026-09-01T00:00:00.000Z', '2026-10-31T23:00:00.000Z']);
    expect(next.throttleMinutes).toBe(15);
  });

  it('rejects invalid values', () => {
    expect(() => parseSettingsUpdate({ endpointEnabled: 'yes' }, SETTINGS)).toThrow();
    expect(() => parseSettingsUpdate({ planHistory: [{ from: 'x', plan: 'pro', source: 'manual' }] }, SETTINGS)).toThrow();
    expect(() => parseSettingsUpdate({ planHistory: [{ from: '2026-01-01', plan: 'team', source: 'manual' }] }, SETTINGS)).toThrow();
  });

  it('accepts a whole limit threshold from 50 to 100', () => {
    expect(parseSettingsUpdate({ limitThreshold: 98 }, SETTINGS).limitThreshold).toBe(98);
    expect(parseSettingsUpdate({ limitThreshold: 100 }, SETTINGS).limitThreshold).toBe(100);
    for (const bad of [49, 101, 97.5, '95', null])
      expect(() => parseSettingsUpdate({ limitThreshold: bad }, SETTINGS)).toThrow();
  });

  it('accepts a whole weekly limit threshold from 50 to 100', () => {
    expect(parseSettingsUpdate({ weekLimitThreshold: 99 }, SETTINGS).weekLimitThreshold).toBe(99);
    expect(parseSettingsUpdate({ weekLimitThreshold: 50 }, SETTINGS).weekLimitThreshold).toBe(50);
    expect(parseSettingsUpdate({ limitThreshold: 90 }, SETTINGS).weekLimitThreshold).toBe(98);
    for (const bad of [49, 101, 97.5, '98', null])
      expect(() => parseSettingsUpdate({ weekLimitThreshold: bad }, SETTINGS)).toThrow();
  });

  it('accepts whole minutes from 15 to 1440 between endpoint calls', () => {
    expect(parseSettingsUpdate({ throttleMinutes: 15 }, SETTINGS).throttleMinutes).toBe(15);
    expect(parseSettingsUpdate({ throttleMinutes: 1440 }, SETTINGS).throttleMinutes).toBe(1440);
    for (const bad of [14, 1441, 30.5, '30', null])
      expect(() => parseSettingsUpdate({ throttleMinutes: bad }, SETTINGS)).toThrow();
  });

  it('ignores unknown fields', () => {
    expect(parseSettingsUpdate({ theme: 'dark' }, SETTINGS)).toEqual(SETTINGS);
  });
});

describe('parseManualReading', () => {
  it('builds a manual snapshot with the reset rounded to the minute', () => {
    expect(parseManualReading({ fiveHour: 12, weekly: 44, weeklyResetsAt: '2026-10-07T20:00:20Z' }, NOW)).toEqual({
      fiveHour: 12,
      source: 'manual',
      ts: '2026-10-02T10:00:00.000Z',
      weekly: 44,
      weeklyResetsAt: '2026-10-07T20:00:00.000Z',
    });
  });

  it('keeps the Claude Code share, a percentage', () => {
    const reading = parseManualReading({ claudeCodeShare: 80, weekly: 44, weeklyResetsAt: '2026-10-07T20:00:00Z' }, NOW);
    expect(reading.claudeCodeShare).toBe(80);
    expect(() => parseManualReading({ claudeCodeShare: 101, weekly: 44, weeklyResetsAt: '2026-10-07T20:00:00Z' }, NOW)).toThrow();
    expect(() => parseManualReading({ claudeCodeShare: 'half', weekly: 44, weeklyResetsAt: '2026-10-07T20:00:00Z' }, NOW)).toThrow();
  });

  it('rejects out-of-range or past values', () => {
    expect(() => parseManualReading({ weekly: 101, weeklyResetsAt: '2026-10-07T20:00:00Z' }, NOW)).toThrow();
    expect(() => parseManualReading({ weekly: 10, weeklyResetsAt: '2026-10-01T20:00:00Z' }, NOW)).toThrow();
    expect(() => parseManualReading({ fiveHour: -1, weekly: 10, weeklyResetsAt: '2026-10-07T20:00:00Z' }, NOW)).toThrow();
    expect(() => parseManualReading(null, NOW)).toThrow();
    expect(() => parseManualReading({ weekly: 10, weeklyResetsAt: '2026-10-20T20:00:00Z' }, NOW)).toThrow();
  });
});

describe('scheduleFullScans', () => {
  const HOUR = 3_600_000;
  const done: CollectResult = { status: {} };

  function scheduled(result: CollectResult = done) {
    const run = vi.fn(async (_options: { dataDir: string; fullScan?: boolean }) => result);
    return { collect: scheduleFullScans(run as never), run };
  }
  const fullScans = (run: { mock: { calls: { fullScan?: boolean }[][] } }) => run.mock.calls.map(([options]) => options.fullScan);

  it('scans in full the first time, then only recent transcripts until an hour has passed', async () => {
    const { collect, run } = scheduled();
    for (const at of [0, 60_000, HOUR - 1, HOUR, HOUR + 60_000, 2 * HOUR])
      await collect({ claudeDir: 'c', dataDir: 'd', now: at });
    expect(fullScans(run)).toEqual([true, false, false, true, false, true]);
  });

  it('does not count a run skipped by the lock, or one that failed', async () => {
    const skipped = scheduled({ skipped: 'locked' });
    await skipped.collect({ claudeDir: 'c', dataDir: 'd', now: 0 });
    await skipped.collect({ claudeDir: 'c', dataDir: 'd', now: 1000 });
    expect(fullScans(skipped.run)).toEqual([true, true]);

    const failing = scheduled();
    failing.run.mockRejectedValueOnce(new Error('disk full'));
    await expect(failing.collect({ claudeDir: 'c', dataDir: 'd', now: 0 })).rejects.toThrow('disk full');
    await failing.collect({ claudeDir: 'c', dataDir: 'd', now: 1000 });
    expect(fullScans(failing.run)).toEqual([true, true]);
  });

  it('keeps a schedule per data dir', async () => {
    const { collect, run } = scheduled();
    await collect({ claudeDir: 'c', dataDir: 'a', now: 0 });
    await collect({ claudeDir: 'c', dataDir: 'b', now: 1000 });
    await collect({ claudeDir: 'c', dataDir: 'a', now: 2000 });
    expect(fullScans(run)).toEqual([true, true, false]);
  });
});
