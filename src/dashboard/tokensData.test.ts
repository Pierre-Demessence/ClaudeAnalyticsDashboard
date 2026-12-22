import { describe, expect, it } from 'vitest';

import type { RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';

import { DAY_MS } from '@/core/calibration';
import { branchRanking, cacheDayLabel, cacheScale, cacheTop, effortShade, entrypointRanking, labelStep, logHeight, modelRanking, projectRanking, surfaceName, tokensTiles, usesDayLabels, versionRanking } from '@/dashboard/tokensData';

describe('rankings', () => {
  /** A row of a ranking query: one value's tokens of one model. */
  const row = (key: string, output: number, extra: Partial<UsageQueryRow> = {}): UsageQueryRow => ({ cacheRead: 0, cacheWrite: 0, input: 0, key, output, splitKey: 'claude-opus-5-5', ...extra });
  const shown = (lines: { name: string; total: number }[]) => lines.map(line => [line.name, line.total]);

  it('ranks the model families by all their tokens, with their share', () => {
    const rows = [{ ...row('claude-haiku-4-5', 1), cacheRead: 3 }, row('claude-opus-5-5', 10), row('claude-opus-4-8', 2)];
    expect(modelRanking(rows).map(f => [f.series.label, f.total, f.share])).toEqual([['Opus', 12, 75], ['Haiku', 4, 25]]);
  });

  it('adds up each value\'s rows, one per model, and leaves out a value without tokens', () => {
    const lines = projectRanking([
      row('a', 1, { name: 'app', path: 'S:/app' }),
      row('a', 2, { name: 'app', path: 'S:/app', splitKey: 'claude-haiku-4-5' }),
      row('b', 0, { name: 'idle', path: 'S:/idle' }),
    ]);
    expect(lines).toEqual([{ id: 'a', name: 'app', byModel: { 'claude-haiku-4-5': 2, 'claude-opus-5-5': 1 }, path: 'S:/app', total: 3 }]);
  });

  it('keeps the five largest projects, with nothing for the others', () => {
    const rows = [1, 2, 3, 4, 5, 6].map(n => row(`p${n}`, n, { name: `p${n}` }));
    expect(shown(projectRanking(rows))).toEqual([['p6', 6], ['p5', 5], ['p4', 4], ['p3', 3], ['p2', 2]]);
  });

  it('keeps the four largest branches, groups the others by name and model, then the calls on no branch', () => {
    const rows = [
      ...[6, 5, 4, 3, 2, 1].map(n => row(`b${n}`, n, { name: 'main', projectName: `p${n}` })),
      row('b1', 1, { name: 'main', projectName: 'p1', splitKey: 'claude-haiku-4-5' }),
      row('', 100),
    ];
    const lines = branchRanking(rows);
    expect(shown(lines)).toEqual([['main', 6], ['main', 5], ['main', 4], ['main', 3], ['2 more branches', 4], ['No branch', 100]]);
    expect(lines.map(line => line.project)).toEqual(['p6', 'p5', 'p4', 'p3', undefined, undefined]);
    expect(lines[4]!.byModel).toEqual({ 'claude-haiku-4-5': 1, 'claude-opus-5-5': 3 });
    expect(lines.map(line => line.muted ?? false)).toEqual([false, false, false, false, true, true]);
  });

  it('names a fifth value as one more', () => {
    const rows = [1, 2, 3, 4, 5].map(n => row(`e${n}`, n));
    expect(entrypointRanking(rows).at(-1)!.name).toBe('1 more entrypoint');
  });

  it('names the clients, and the calls of an unknown one', () => {
    expect(shown(entrypointRanking([row('cli', 2), row('claude-vscode', 3), row('', 1), row('other-client', 4)]))).toEqual([['other-client', 4], ['VS Code', 3], ['Terminal', 2], ['Unknown', 1]]);
    expect(surfaceName(undefined)).toBe('Unknown');
  });

  it('lists the versions newest first, as numbers, the calls without one last and out of the older ones\' count', () => {
    const rows = [row('2.1.99', 9), row('', 8), row('2.1.300', 1), row('2.1.301', 1), row('2.2.0', 1), row('2.1.100', 5)];
    const lines = versionRanking(rows);
    expect(shown(lines)).toEqual([['2.2.0', 1], ['2.1.301', 1], ['2.1.300', 1], ['2.1.100', 5], ['1 older version', 9], ['Unknown', 8]]);
    expect(lines.map(line => line.muted ?? false)).toEqual([false, false, false, false, true, true]);
    // Four versions fill the lines: there is no older one to name.
    expect(shown(versionRanking(rows.slice(1)))).toEqual([['2.2.0', 1], ['2.1.301', 1], ['2.1.300', 1], ['2.1.100', 5], ['Unknown', 8]]);
  });

  it('keeps the calls of an unknown client out of the count of the others', () => {
    const rows = [...[6, 5, 4, 3, 2].map(n => row(`e${n}`, n)), row('', 1)];
    expect(shown(entrypointRanking(rows)).slice(4)).toEqual([['1 more entrypoint', 2], ['Unknown', 1]]);
  });
});

describe('tokensTiles', () => {
  const NOW = Date.parse('2026-10-08T12:00:00Z');
  const ctx: RangeContext = { firstMessage: Date.parse('2026-09-01T08:00:00Z'), now: NOW, resets: [], timeZone: 'UTC' };
  /** Mon 5 Oct to Mon 12 Oct, read on Thu 8 Oct. */
  const range = { from: Date.parse('2026-10-05T00:00:00Z'), to: Date.parse('2026-10-12T00:00:00Z') };
  const previous = { from: range.from - 7 * DAY_MS, to: NOW - 7 * DAY_MS };
  const figures = (values: Partial<UsageQueryRow>): UsageQueryRow => ({ cacheRead: 0, cacheWrite: 0, conversations: 1, input: 0, output: 0, prompts: 1, uncovered: 0, ...values });
  const usage = {
    previousTotals: [figures({ cacheRead: 200, input: 50, output: 80, prompts: 4 })],
    tilesByDay: [figures({ bucket: '2026-10-05', input: 40, output: 10 }), figures({ bucket: '2026-10-07', input: 20, output: 10 })],
    totals: [figures({ cacheRead: 100, cacheWrite: 30, conversations: 2, input: 60, output: 20, prompts: 3 })],
  };
  const tile = (id: string, tiles = tokensTiles({ ctx, previous, range, usage })) => tiles.find(t => t.id === id)!;

  it('lists the range\'s sums with their change against the previous period', () => {
    expect(tokensTiles({ ctx, previous, range, usage }).map(t => [t.label, t.value, t.change])).toEqual([
      ['Input', 60, 20],
      ['Output', 20, -75],
      ['Cache read', 100, -50],
      ['Cache write', 30, undefined],
      ['Conversations', 2, 100],
      ['Prompts', 3, -25],
    ]);
  });

  it('draws each day up to today, zero where it had no call', () => {
    expect(tile('input').spark).toEqual([40, 0, 20, 0]);
  });

  it('draws each weekly window of a long range, zero where it had no call', () => {
    const long = { from: Date.parse('2026-09-14T00:00:00Z'), to: Date.parse('2026-12-07T00:00:00Z') };
    const tiles = tokensTiles({ ctx, range: long, usage: { tilesByWeek: [figures({ bucket: '2026-09-28', input: 7 })], totals: [figures({ input: 7 })] } });
    expect(tile('input', tiles).spark).toEqual([0, 0, 7, 0]);
  });

  it('shows no change without a previous period, or one with no call', () => {
    const changes = (tiles: ReturnType<typeof tokensTiles>) => tiles.map(t => t.change).filter(change => change !== undefined);
    expect(changes(tokensTiles({ ctx, range, usage }))).toEqual([]);
    expect(changes(tokensTiles({ ctx, previous, range, usage: { ...usage, previousTotals: [] } }))).toEqual([]);
  });

  it('shows no change when the previous period starts before the first stored call', () => {
    const tiles = tokensTiles({ ctx: { ...ctx, firstMessage: previous.from + 1 }, previous, range, usage });
    expect(tiles.map(t => t.change).filter(change => change !== undefined)).toEqual([]);
    expect(tile('input', tiles).value).toBe(60);
  });

  it('counts Prompts while fewer than 1 call in 100 was read before the fields it needs', () => {
    const totals = [figures({ calls: 101, prompts: 3, uncovered: 1 })];
    const previousTotals = [figures({ calls: 101, prompts: 4, uncovered: 1 })];
    const prompts = tile('prompts', tokensTiles({ ctx, previous, range, usage: { ...usage, previousTotals, totals } }));
    expect([prompts.value, prompts.change]).toEqual([3, -25]);
  });

  it('knows no Prompts from 1 such call in 100', () => {
    const tiles = tokensTiles({ ctx, previous, range, usage: { ...usage, totals: [figures({ calls: 100, input: 60, prompts: 1, uncovered: 1 })] } });
    expect(tile('prompts', tiles)).toEqual({ id: 'prompts', label: 'Prompts' });
    expect(tile('input', tiles).change).toBe(20);
  });

  it('shows no Prompts change when the previous period has that many such calls', () => {
    const tiles = tokensTiles({ ctx, previous, range, usage: { ...usage, previousTotals: [figures({ calls: 200, input: 50, prompts: 4, uncovered: 2 })] } });
    expect(tile('prompts', tiles).value).toBe(3);
    expect(tile('prompts', tiles).change).toBeUndefined();
    expect(tile('input', tiles).change).toBe(20);
  });
});

describe('cacheTop', () => {
  it('places 100% at the top and the lowest share at the bottom, the reference line between', () => {
    expect(cacheTop(1, 0.5)).toBe(0);
    expect(cacheTop(0.5, 0.5)).toBe(100);
    expect(cacheTop(0.9, 0.5)).toBeCloseTo(20);
    expect(cacheTop(0.9, 0.8)).toBeCloseTo(50);
  });

  it('keeps a share outside the scale on its edge', () => {
    expect(cacheTop(0.1, 0.5)).toBe(100);
    expect(cacheTop(1.2, 0.5)).toBe(0);
  });
});

describe('cacheScale', () => {
  it('starts in 5% steps just under the lowest day', () => {
    expect(cacheScale([0.62, 0.95]).low).toBe(0.55);
    expect(cacheScale([0.3]).low).toBe(0.25);
    expect(cacheScale([0.5, 0.99]).low).toBe(0.45);
  });

  it('never starts above 85%, so the reference line keeps room', () => {
    expect(cacheScale([0.97, 0.99]).low).toBe(0.85);
    expect(cacheScale([]).low).toBe(0.85);
  });

  it('labels the bottom, the 90% reference and the top, with nothing crowding the reference', () => {
    expect(cacheScale([0.97]).ticks).toEqual([0.85, 0.9, 1]);
    expect(cacheScale([0.87]).ticks).toEqual([0.8, 0.85, 0.9, 1]);
    expect(cacheScale([0.62]).ticks).toEqual([0.6, 0.7, 0.8, 0.9, 1]);
    const wide = cacheScale([0.02]);
    expect(wide.low).toBe(0);
    expect(wide.ticks).toEqual([0, 0.25, 0.5, 0.75, 0.9, 1]);
  });

  it('keeps every tick inside the scale', () => {
    for (const shares of [[0.1], [0.4, 0.9], [0.77], [0.99]]) {
      const { low, ticks } = cacheScale(shares);
      expect(ticks.every(tick => tick >= low && tick <= 1)).toBe(true);
    }
  });
});

describe('cache axis labels', () => {
  it('labels each of up to 14 days by its weekday and day number', () => {
    expect(usesDayLabels(14, 'day')).toBe(true);
    expect(labelStep(14, 'day')).toBe(1);
    expect(cacheDayLabel('2026-12-02', true)).toBe('Wed 2');
  });

  it('prints about 7 dates for more days, and for any run of weeks', () => {
    expect(usesDayLabels(15, 'day')).toBe(false);
    expect(labelStep(28, 'day')).toBe(4);
    expect(usesDayLabels(3, 'week')).toBe(false);
    expect(labelStep(14, 'week')).toBe(2);
    expect(labelStep(3, 'week')).toBe(1);
    expect(cacheDayLabel('2026-12-02', false)).toBe('2 Dec');
  });
});

describe('logHeight', () => {
  it('gives the largest bin the full height, an empty one none and a single message a visible bar', () => {
    expect(logHeight(1000, 1000)).toBeCloseTo(100);
    expect(logHeight(0, 1000)).toBe(0);
    expect(logHeight(1, 100000)).toBeGreaterThanOrEqual(2);
  });
});

describe('effortShade', () => {
  it('gives each effort level its own step of the ramp, lowest to highest', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max'].map(effortShade)).toEqual([1, 2, 3, 4, 5]);
  });

  it('puts a level it does not know in the middle', () => {
    expect(effortShade('ultra')).toBe(3);
  });
});
