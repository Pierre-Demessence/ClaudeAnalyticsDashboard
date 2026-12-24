import { describe, expect, it } from 'vitest';

import type { InsightsOptions, Tip } from './insights.ts';
import type { Range } from './range.ts';
import type { ApiEvent, UsageRecord } from './types.ts';

import { buildInsights, buildTips } from './insights.ts';
import { createRecordIndex } from './recordIndex.ts';
import { projectKey } from './usageQuery.ts';

const START = Date.parse('2026-10-02T08:00:00Z');
const RANGE: Range = { from: Date.parse('2026-10-01T00:00:00Z'), to: Date.parse('2026-10-08T00:00:00Z') };
const SONNET = 'claude-sonnet-5-6';
const FABLE = 'claude-fable-5-2';

/** A call `seconds` after the start, on Opus 5.5 unless said otherwise. */
function call(seconds: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const sessionId = 'sessionId' in extra ? extra.sessionId : 's1';
  return {
    cacheRead: 0,
    cacheWrite1h: 0,
    cacheWrite5m: 0,
    input: 0,
    key: `${sessionId}-${extra.agentId ?? 'main'}-${seconds}-${extra.promptId ?? ''}`,
    model: 'claude-opus-5-5',
    output: 0,
    project: 'proj',
    sessionId,
    ts: new Date(START + seconds * 1000).toISOString(),
    ...extra,
  };
}

interface Options extends InsightsOptions {
  events?: ApiEvent[];
  range?: Range;
  resets?: number[];
}

function insights(records: UsageRecord[], { events = [], range = RANGE, resets = [], ...options }: Options = {}) {
  const sorted = [...records].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  return buildInsights(createRecordIndex(sorted), range, events, { resets, timeZone: 'UTC', titles: { s1: { title: 'One' } } }, options);
}

const tipOf = <K extends Tip['kind']>(tips: Tip[], kind: K) => tips.find(tip => tip.kind === kind) as (Tip & { kind: K }) | undefined;

/** A chain with one write of each cause; `compaction` needs its event, at 1080 s. */
const CAUSES = [
  call(0, { cacheWrite5m: 100_000 }),
  call(60, { cacheRead: 100_000, cacheWrite5m: 20_000 }),
  call(1000, { cacheWrite5m: 120_000 }),
  call(1030, { cacheWrite5m: 120_000, model: SONNET }),
  call(1060, { cacheWrite5m: 120_000, model: SONNET }),
  call(1100, { cacheWrite5m: 40_000, model: SONNET }),
  call(1200, { cacheRead: 40_000, model: SONNET }),
];
const COMPACTION: ApiEvent[] = [{ key: 'c', kind: 'compaction', sessionId: 's1', ts: new Date(START + 1_080_000).toISOString() }];

describe('cache writes by cause', () => {
  it('counts each cause\'s calls and cost, which sum to the cost of all cache writes', () => {
    const { causes, writes } = insights(CAUSES, { events: COMPACTION });
    const rows = Object.entries(causes).map(([cause, { calls, cost }]) => [cause, calls, Math.round(cost * 100) / 100]);
    expect(rows).toEqual(expect.arrayContaining([['first', 1, 0.5], ['growth', 1, 0.1], ['idle', 1, 0.6], ['model', 1, 0.3], ['unexplained', 1, 0.3], ['compaction', 1, 0.1]]));
    expect(rows).toHaveLength(6);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.bucket).toBe('2026-10-02');
    expect(writes[0]!.fresh).toBeCloseTo(0.7, 9);
    expect(writes[0]!.again).toBeCloseTo(1.2, 9);
  });

  it('keeps each call\'s cause from its whole chain under a filter', () => {
    const { causes } = insights(CAUSES, { events: COMPACTION, filter: { models: [SONNET] } });
    expect([causes.first.calls, causes.growth.calls, causes.idle.calls, causes.model.calls, causes.unexplained.calls, causes.compaction.calls]).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('buckets by day up to 62 days and by weekly window past them', () => {
    const records = [call(0, { cacheWrite5m: 1000 }), call(86_400, { cacheWrite5m: 1000, sessionId: 's2' })];
    expect(insights(records).writes.map(row => row.bucket)).toEqual(['2026-10-02', '2026-10-03']);
    const long = { from: Date.parse('2026-07-01T00:00:00Z'), to: RANGE.to };
    expect(insights(records, { range: long }).writes.map(row => row.bucket)).toEqual(['2026-09-28']);
    expect(insights(records, { range: long }).baseline.buckets.map(row => row.bucket)).toEqual(['2026-09-28']);
  });

  it('keys a weekly window by its start once reset times are stored', () => {
    const records = [call(0, { cacheWrite5m: 1000 }), call(18_000, { cacheWrite5m: 1000, sessionId: 's2' })];
    const long = { from: Date.parse('2026-07-01T00:00:00Z'), to: RANGE.to };
    // The reset falls between the two calls.
    const { baseline, writes } = insights(records, { range: long, resets: [Date.parse('2026-10-02T12:00:00Z')] });
    const windows = ['2026-09-25T12:00:00.000Z', '2026-10-02T12:00:00.000Z'];
    expect(writes.map(row => row.bucket)).toEqual(windows);
    expect(baseline.buckets.map(row => row.bucket)).toEqual(windows);
  });
});

describe('savings', () => {
  it('prices the same tokens without a cache, on the models used and on Opus, over the priced calls', () => {
    const { savings } = insights([
      call(0, { cacheRead: 1_000_000, cacheWrite5m: 1_000_000, input: 1_000_000, output: 1_000_000 }),
      call(10, { cacheRead: 1_000_000, model: SONNET, output: 100_000, sessionId: 's2' }),
      // Fast mode doubles what was billed, not what Opus costs today.
      call(20, { input: 1_000_000, sessionId: 's3', speed: 'fast' }),
      call(30, { input: 1_000_000, model: 'mystery-1', sessionId: 's4' }),
    ]);
    expect(savings.actual).toBeCloseTo(29.2 + 1.1 + 8, 9);
    expect(savings.uncached).toBeCloseTo(32 + 3 + 8, 9);
    expect(savings.opus).toBeCloseTo(32 + 6 + 4, 9);
  });
});

describe('what stays in the context', () => {
  const context = {
    mcp__playwright__click: { chars: 0, images: 1, results: 1 },
    mcp__playwright__snapshot: { chars: 4800, images: 0, results: 2 },
    Read: { chars: 2400, images: 0, results: 1 },
  };

  it('sums per tool what its results added and what reading them again cost, past the range\'s end too', () => {
    const records = [
      call(0, { cacheWrite5m: 10_000, context }),
      call(60, { cacheRead: 10_000, cacheWrite5m: 2000 }),
      call(120, { cacheRead: 12_000, cacheWrite5m: 100 }),
    ];
    const { carrying } = insights(records, { range: { from: RANGE.from, to: START + 30_000 } });
    expect(carrying.map(tool => [tool.name, tool.tokens, tool.readTokens, tool.images])).toEqual([['MCP playwright', 3600, 7200, 1], ['Read', 1000, 2000, 0]]);
    expect(carrying[0]!.cost).toBeCloseTo(7200 * 0.2 / 1_000_000, 12);
    expect(carrying[1]!.cost).toBeCloseTo(2000 * 0.2 / 1_000_000, 12);
  });

  it('reads nothing again of a chain\'s last call', () => {
    const [read] = insights([call(0, { cacheWrite5m: 1000, context: { Read: context.Read } })]).carrying;
    expect(read).toEqual({ name: 'Read', cost: 0, images: 0, readTokens: 0, tokens: 1000 });
  });
});

describe('baseline', () => {
  const DAY = 86_400;
  const records = [
    // Started before the range: its later call inside does not count.
    call(-2 * DAY, { cacheWrite5m: 50_000, sessionId: 's0' }),
    call(0, { cacheRead: 50_000, sessionId: 's0' }),
    call(10, { cacheRead: 2000, cacheWrite5m: 8000, output: 1_000_000 }),
    call(20, { cacheWrite5m: 999_000, sessionId: 's2', sidechain: true }),
    call(21, { cacheWrite5m: 20_000, sessionId: 's2' }),
    call(30, { cacheWrite5m: 30_000, sessionId: 's3' }),
    call(2 * DAY, { cacheWrite5m: 40_000, model: SONNET, sessionId: 's4' }),
    call(2 * DAY + 10, { cacheRead: 40_000 }),
  ];

  it('takes the median first main prompt of the conversations started in the range, per day with one', () => {
    const { baseline } = insights(records);
    expect(baseline.tokens).toBe(25_000);
    expect(baseline.buckets.map(row => [row.bucket, row.tokens])).toEqual([['2026-10-02', 20_000], ['2026-10-04', 40_000]]);
    expect(baseline.previous).toBeUndefined();
  });

  it('prices that prompt, its output aside, and leaves an unpriced one out of the cost', () => {
    const one = (extra: Partial<UsageRecord>) => insights([call(0, { cacheRead: 2000, cacheWrite5m: 8000, output: 1_000_000, ...extra })]).baseline;
    expect(one({}).cost).toBeCloseTo((2000 * 0.2 + 8000 * 5) / 1_000_000, 12);
    expect(one({ model: 'mystery-1' })).toMatchObject({ tokens: 10_000 });
    expect(one({ model: 'mystery-1' }).cost).toBeUndefined();
  });

  it('gives the same figures over the previous period', () => {
    const previous = { from: Date.parse('2026-09-24T00:00:00Z'), to: RANGE.from };
    expect(insights(records, { previous }).baseline.previous).toMatchObject({ tokens: 50_000 });
  });

  it('counts a conversation whose first main call matches the filter', () => {
    const { baseline } = insights(records, { filter: { models: [SONNET] } });
    expect(baseline.tokens).toBe(40_000);
    expect(baseline.buckets).toHaveLength(1);
  });
});

describe('far above the usual', () => {
  it('lists the calls from $1, costliest first, each with its reason', () => {
    const records = [
      call(0, { cacheWrite5m: 400_000 }),
      call(1000, { cacheWrite5m: 400_000 }),
      call(1030, { cacheWrite5m: 500_000, model: FABLE }),
      call(1060, { cacheRead: 500_000, model: FABLE, output: 100_000 }),
      call(1090, { cacheRead: 500_000, cacheWrite5m: 400, model: FABLE }),
      call(2000, { cacheRead: 6_000_000, sessionId: 's2' }),
      call(2010, { input: 250_000, sessionId: 's3' }),
      call(2020, { input: 249_999, sessionId: 's4' }),
      call(2030, { cacheWrite5m: 300_000, sessionId: undefined }),
    ];
    const { calls } = insights(records).feed;
    expect(calls.map(row => [row.reason, Math.round(row.cost * 100) / 100])).toEqual([['model', 5], ['output', 4.1], ['first', 2], ['idle', 2], ['growth', 1.5], ['cacheRead', 1.2], ['input', 1]]);
    expect(calls[0]).toMatchObject({ model: FABLE, project: { name: 'proj', path: 'proj' }, sessionId: 's1', title: 'One', ts: START + 1_030_000 });
    expect(calls[3]!.pauseMs).toBe(1_000_000);
    expect(calls[2]).not.toHaveProperty('pauseMs');
    expect(calls[2]).not.toHaveProperty('model');
    expect(calls[4]).not.toHaveProperty('sessionId');
  });

  it('lists the conversations from 20× the median of the stored ones, by their calls of the range', () => {
    const small = Array.from({ length: 8 }, (_, i) => call(i, { input: 25_000, sessionId: `small-${i}` }));
    const records = [
      ...small,
      call(100, { input: 250_000, sessionId: 'x' }),
      call(200, { input: 250_000, sessionId: 'x' }),
      call(300, { input: 499_000, sessionId: 'y' }),
      // Over the median in all, but not within the range.
      call(-10 * 86_400, { input: 500_000, sessionId: 'z' }),
      call(400, { input: 25_000, sessionId: 'z' }),
    ];
    const { conversations } = insights(records).feed;
    expect(conversations.map(row => [row.sessionId, row.cost, row.ts])).toEqual([['x', 2, START + 100_000]]);
    expect(conversations[0]!.times).toBeCloseTo(20, 9);
  });
});

describe('tips', () => {
  /** Two calls of one conversation with a pause between them: the second writes the prompt again. */
  const paused = (tokens: number, sessionId = 's1') => [call(0, { cacheWrite5m: tokens, sessionId }), call(1000, { cacheWrite5m: tokens, sessionId })];

  it('sums the pauses that outlived the cache and the model switches, largest first, and links where each cost most', () => {
    const { tips } = insights([
      ...paused(400_000),
      ...paused(100_000, 's2'),
      call(0, { cacheWrite5m: 500_000, sessionId: 's3' }),
      call(30, { cacheWrite5m: 500_000, model: SONNET, sessionId: 's3' }),
    ]);
    expect(tips.map(tip => tip.kind)).toEqual(['pauses', 'switches']);
    expect(tipOf(tips, 'pauses')).toMatchObject({ conversation: { sessionId: 's1', title: 'One' }, count: 2 });
    expect(tipOf(tips, 'pauses')!.amount).toBeCloseTo(500_000 * 4.8 / 1_000_000, 9);
    expect(tipOf(tips, 'switches')).toMatchObject({ conversation: { sessionId: 's3' }, count: 1 });
    expect(tipOf(tips, 'switches')!.amount).toBeCloseTo(500_000 * 2.4 / 1_000_000, 9);
  });

  it('leaves a subagent\'s pauses out of the pauses tip: its count, its amount and the conversation it links', () => {
    const agent: Partial<UsageRecord> = { agentId: 'a', sessionId: 's2', sidechain: true };
    const { tips } = insights([
      ...paused(300_000),
      call(0, { cacheWrite5m: 500_000, ...agent }),
      call(1000, { cacheWrite5m: 500_000, ...agent }),
    ]);
    expect(tipOf(tips, 'pauses')).toMatchObject({ conversation: { sessionId: 's1' }, count: 1 });
    expect(tipOf(tips, 'pauses')!.amount).toBeCloseTo(300_000 * 4.8 / 1_000_000, 9);
  });

  it('gives alone the tips the section has without a filter', () => {
    const context = { Read: { chars: 4_800_000, images: 0, results: 100 } };
    const later = [2060, 2120, 2180].map(seconds => call(seconds, { cacheRead: 1000 }));
    const records = [...paused(400_000), call(2000, { cacheRead: 1000, context }), ...later];
    const index = createRecordIndex(records);
    const ctx = { resets: [], timeZone: 'UTC', titles: { s1: { title: 'One' } } };
    const tips = buildTips(index, RANGE, [], ctx);
    expect(tips.length).toBeGreaterThan(1);
    expect(tips).toEqual(buildInsights(index, RANGE, [], ctx).tips);
  });

  it('shows a tip from $1', () => {
    expect(insights(paused(208_334)).tips).toHaveLength(1);
    expect(insights(paused(208_333)).tips).toEqual([]);
  });

  it('shows a tip from 0.5 % of the range\'s cost', () => {
    // The pause costs $1.92 and the two calls $4; the other conversation makes up the rest.
    const beside = (output: number) => insights([...paused(400_000), call(10, { output, sessionId: 'big' })]);
    expect(beside(18_900_000).tips).toHaveLength(1);
    expect(beside(19_100_000).tips).toEqual([]);
    expect(beside(19_100_000).cost).toBeCloseTo(386, 9);
  });

  it('says what carrying the tool results over 10,000 tokens cost', () => {
    const context = { Bash: { chars: 24_000, images: 0, results: 1 }, Read: { chars: 4_800_000, images: 0, results: 100 } };
    const later = [60, 120, 180].map(seconds => call(seconds, { cacheRead: 1000 }));
    const { tips } = insights([call(0, { cacheRead: 1000, context }), ...later]);
    // Bash's 10,000 tokens are not over, so Read's 2,000,000 alone, read three times.
    expect(tips).toHaveLength(1);
    expect(tips[0]).toMatchObject({ conversation: { sessionId: 's1' }, count: 100, kind: 'results' });
    expect(tips[0]!.amount).toBeCloseTo(1.2, 9);
  });

  it('counts the small prompts on Opus or Fable at Sonnet\'s price', () => {
    const main = (seconds: number, promptId: string, extra: Partial<UsageRecord> = {}) => call(seconds, { input: 1_000_000, promptId, ...extra });
    const { tips } = insights([
      main(0, 'two', { output: 600 }),
      main(1, 'two', { output: 400 }),
      main(10, 'three'),
      main(11, 'three'),
      main(12, 'three'),
      main(20, 'long', { output: 1001 }),
      main(30, 'started-by-claude', { auto: true }),
      call(40, { input: 1_000_000 }),
      main(50, 'sonnet', { model: SONNET }),
      // Its subagent's calls neither count against it nor in what it saves.
      main(60, 'delegates'),
      main(61, 'delegates', { agentId: 'a', sidechain: true }),
      main(62, 'delegates', { agentId: 'a', sidechain: true }),
      main(63, 'delegates', { agentId: 'a', sidechain: true }),
      // Its two earlier calls, before the range, make it three.
      main(-10 * 86_400, 'straddles'),
      main(-10 * 86_400 + 1, 'straddles'),
      main(70, 'straddles'),
    ]);
    expect(tips).toHaveLength(1);
    expect(tips[0]).toMatchObject({ count: 2, kind: 'prompts' });
    // Opus 5.5 costs twice what Sonnet 5.6 does, output included.
    expect(tips[0]!.amount).toBeCloseTo(4.01 + 2, 9);
    expect(tips[0]).not.toHaveProperty('conversation');
  });

  it('judges a prompt\'s size over all its main calls, whatever the filter', () => {
    const records = [
      call(0, { input: 1_000_000, promptId: 'p' }),
      call(1, { input: 1_000_000, model: SONNET, promptId: 'p' }),
      call(2, { input: 1_000_000, model: SONNET, promptId: 'p' }),
    ];
    expect(insights(records, { filter: { models: ['claude-opus-5-5'] } }).tips).toEqual([]);
  });

  describe('a project under the usual cache hit', () => {
    /** `count` calls of one project, each with a prompt of `prompt` tokens, 90 % of it read. */
    const project = (name: string, count: number, prompt = 100_000) => Array.from({ length: count }, (_, i) => call(i, {
      cacheRead: prompt * 0.9,
      cacheWrite5m: prompt * 0.1,
      cwd: `/work/${name}`,
      sessionId: name,
    }));
    /** One large call of another project, which sets the usual cache hit. */
    const rest = (read: number, write: number) => call(500, { cacheRead: read, cacheWrite5m: write, cwd: '/work/rest', sessionId: 'rest' });

    it('says what its gap cost, at the write price less the read price', () => {
      const tip = tipOf(insights([...project('a', 100), rest(9_900_000, 100_000)]).tips, 'project')!;
      expect(tip.project).toEqual({ name: 'a', key: projectKey('/work/a'), path: '/work/a' });
      expect([tip.hit, tip.usual]).toEqual([0.9, 0.945]);
      expect(tip.amount).toBeCloseTo(0.045 * 10_000_000 * 4.8 / 1_000_000, 9);
    });

    it('prices the gap on the tokens written, not on the whole prompt', () => {
      // Large prompts read nearly all from a 1-hour cache, then small ones that only write.
      const main = Array.from({ length: 200 }, (_, i) => call(i, { cacheRead: 199_000, cacheWrite1h: 1000, cwd: '/work/a', sessionId: 'a' }));
      const agent = Array.from({ length: 200 }, (_, i) => call(i, { agentId: 'x', cacheWrite5m: 20_000, cwd: '/work/a', model: SONNET, sessionId: 'a', sidechain: true }));
      const tip = tipOf(insights([...main, ...agent, rest(55_200_000, 800_000)]).tips, 'project')!;
      expect(tip.usual).toBeCloseTo(0.95, 9);
      // 2M of the 4.2M written, which cost $11.16 more than reading them.
      expect(tip.amount).toBeCloseTo(2 / 4.2 * (0.2 * 7.8 + 4 * 2.4), 9);
      expect(tip.amount).toBeLessThanOrEqual(0.2 * 8 + 4 * 2.5);
    });

    it('counts no more than the project wrote, and nothing for one that wrote nothing', () => {
      const calls = (name: string, extra: Partial<UsageRecord>) => Array.from({ length: 100 }, (_, i) => call(i, { cwd: `/work/${name}`, sessionId: name, ...extra }));
      const { tips } = insights([...calls('b', { input: 1_000_000 }), ...calls('a', { cacheWrite5m: 10_000, input: 90_000 }), rest(990_000_000, 10_000_000)]);
      const tip = tipOf(tips, 'project')!;
      expect(tip.project.name).toBe('a');
      expect(tip.amount).toBeCloseTo(4.8, 9);
    });

    it('needs 100 calls and a hit 3 points under', () => {
      expect(tipOf(insights([...project('a', 99), rest(9_900_000, 100_000)]).tips, 'project')).toBeUndefined();
      expect(tipOf(insights([...project('a', 100), rest(9_600_000, 400_000)]).tips, 'project')).toBeDefined();
      expect(tipOf(insights([...project('a', 100), rest(9_580_000, 420_000)]).tips, 'project')).toBeUndefined();
    });

    it('names the costliest such project only', () => {
      const { tips } = insights([...project('a', 100), ...project('c', 100, 200_000), rest(99_000_000, 1_000_000)]);
      expect(tips.filter(tip => tip.kind === 'project')).toHaveLength(1);
      expect(tipOf(tips, 'project')!.project.name).toBe('c');
    });

    it('never names the temporary folders, which are no one project to fix', () => {
      const scratch = project('t', 100, 200_000).map(record => ({ ...record, cwd: '/tmp/t' }));
      const { tips } = insights([...project('a', 100), ...scratch, rest(99_000_000, 1_000_000)]);
      expect(tipOf(tips, 'project')!.project.name).toBe('a');
    });
  });
});

describe('server overloads', () => {
  const overload = (seconds: number, sessionId?: string): ApiEvent => ({ key: `${sessionId}-${seconds}`, kind: 'overload', ts: new Date(START + seconds * 1000).toISOString(), ...sessionId && { sessionId } });
  const records = [call(0, { cwd: '/work/a' }), call(0, { cwd: '/work/b', sessionId: 's2' })];
  const events = [overload(10, 's1'), overload(70, 's1'), overload(2000, 's2'), overload(3000), ...COMPACTION];

  it('counts the range\'s, one per conversation and 15 minutes, with the time of the last', () => {
    expect(insights(records, { events }).overloads).toEqual({ count: 3, last: START + 3_000_000 });
  });

  it('gives none in a range without one', () => {
    expect(insights(records)).not.toHaveProperty('overloads');
    expect(insights(records, { events, range: { from: 0, to: 1000 } })).not.toHaveProperty('overloads');
  });

  it('merges them before the range picks, so a burst across its start is not counted again', () => {
    const range = { from: START + 30_000, to: RANGE.to };
    expect(insights(records, { events, range }).overloads).toEqual({ count: 2, last: START + 3_000_000 });
  });

  it('keeps those of the Project filter\'s conversations', () => {
    expect(insights(records, { events, filter: { projects: [projectKey('/work/a')] } }).overloads).toEqual({ count: 1, last: START + 10_000 });
    expect(insights(records, { events, filter: { projects: [projectKey('/work/none')] } })).not.toHaveProperty('overloads');
  });

  it('shows none under a Model or Branch filter, since an event has neither', () => {
    expect(insights(records, { events, filter: { models: ['claude-opus-5-5'] } })).not.toHaveProperty('overloads');
    expect(insights(records, { events, filter: { branches: [''] } })).not.toHaveProperty('overloads');
  });
});

describe('your usual cache hit', () => {
  it('is that of every stored call, whatever the range and the filters, and absent without any input', () => {
    const records = [call(0, { cacheRead: 900, input: 100 }), call(60, { cacheRead: 700, input: 300, model: SONNET })];
    expect(insights(records, { filter: { models: [SONNET] }, range: { from: 0, to: 1000 } }).usualHit).toBeCloseTo(0.8, 9);
    expect(insights([call(0, { output: 10 })]).usualHit).toBeUndefined();
  });
});

describe('a range without a matching call', () => {
  it('has nothing to show', () => {
    for (const options of [{ filter: { models: ['claude-haiku-5-5'] } }, { range: { from: 0, to: 1000 } }]) {
      const { baseline, carrying, causes, cost, feed, savings, tips, writes } = insights(CAUSES, options);
      expect({ baseline, carrying, cost, feed, savings, tips, writes }).toEqual({ baseline: { buckets: [] }, carrying: [], cost: 0, feed: { calls: [], conversations: [] }, savings: { actual: 0, opus: 0, uncached: 0 }, tips: [], writes: [] });
      expect(Object.values(causes).every(cause => cause.calls === 0 && cause.cost === 0)).toBe(true);
    }
  });
});
