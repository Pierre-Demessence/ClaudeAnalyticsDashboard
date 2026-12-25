import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { DAY_MS } from './calibration.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { createRecordIndex } from './recordIndex.ts';
import { runNamedQueries, summaryUsage } from './usageQueries.ts';
import { textKey } from './usageQuery.ts';

const START = Date.parse('2026-10-01T12:00:00Z');

function rec(ts: number, model: string): UsageRecord {
  return { cacheRead: 5, cacheWrite1h: 0, cacheWrite5m: 3, cwd: 'S:\\Dev\\app', input: 2, key: `${ts}${model}`, model, output: 7, project: 'p', ts: new Date(ts).toISOString() };
}

const index = createRecordIndex([rec(START, 'claude-opus-5-5'), rec(START + 60_000, 'claude-sonnet-5-5'), rec(START + 2 * DAY_MS, 'claude-opus-5-5')]);
const ctx = { resets: [], timeZone: 'UTC', titles: {} };

const TOKENS = { view: 'tokens' } as const;

describe('runNamedQueries', () => {
  const short = { from: START - DAY_MS, to: START + 5 * DAY_MS };
  const long = { from: START - 100 * DAY_MS, to: START + DAY_MS };
  const before = { from: START - 2 * DAY_MS, to: START - DAY_MS };

  it('answers the chart per model for the days and the weeks of a short range', () => {
    const answers = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(answers.chartByDay!.map(row => [row.bucket, row.key, row.calls])).toEqual([
      ['2026-10-01', 'claude-opus-5-5', 1],
      ['2026-10-01', 'claude-sonnet-5-5', 1],
      ['2026-10-03', 'claude-opus-5-5', 1],
    ]);
    expect(answers.chartByDay![0]).toMatchObject({ cacheRead: 5, cacheWrite: 3, input: 2, output: 7 });
    expect(answers.chartByWeek!.reduce((sum, row) => sum + row.calls!, 0)).toBe(3);
  });

  it('narrows the answers to the filter, and gives empty ones for a value matching nothing', () => {
    const range = { from: START - DAY_MS, to: START + 5 * DAY_MS };
    const opus = runNamedQueries(index, range, ctx, { models: ['claude-opus-5-5'] }, TOKENS);
    expect(opus.chartByDay!.map(row => [row.bucket, row.key, row.calls])).toEqual([['2026-10-01', 'claude-opus-5-5', 1], ['2026-10-03', 'claude-opus-5-5', 1]]);
    expect(opus.chartByWeek!.reduce((sum, row) => sum + row.calls!, 0)).toBe(2);
    const nothing = runNamedQueries(index, range, ctx, { projects: ['nothing'] }, { previous: before, view: 'tokens' });
    for (const name of ['chartByDay', 'chartByWeek', 'totals', 'previousTotals', 'tilesByDay', 'byBranch', 'byEntrypoint', 'byProject', 'byVersion'] as const)
      expect(nothing[name], name).toEqual([]);
  });

  it('offers every value of the range to the filters, whatever is picked', () => {
    const answers = runNamedQueries(index, short, ctx, { models: ['claude-sonnet-5-5'] }, TOKENS);
    expect(answers.modelOptions!.map(row => [row.key, row.input, row.output, row.cacheRead, row.cacheWrite])).toEqual([['claude-opus-5-5', 4, 14, 10, 6], ['claude-sonnet-5-5', 2, 7, 5, 3]]);
    expect(answers.projectOptions!.map(row => [row.name, row.input])).toEqual([['app', 6]]);
    // No call has a branch: one row without a name, which is no option.
    expect(answers.branchOptions).toEqual([{ cacheRead: 15, cacheWrite: 9, input: 6, key: '', output: 21 }]);
    expect(runNamedQueries(index, short, ctx, { models: ['claude-sonnet-5-5'] }, { view: 'activity' }).modelOptions).toEqual(answers.modelOptions);
  });

  it('splits each ranking row by model', () => {
    const answers = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(answers.byProject!.map(row => [row.name, row.splitKey, row.calls])).toEqual([['app', 'claude-opus-5-5', 2], ['app', 'claude-sonnet-5-5', 1]]);
    expect(answers.byVersion!.map(row => [row.key, row.splitKey, row.calls])).toEqual([['', 'claude-opus-5-5', 2], ['', 'claude-sonnet-5-5', 1]]);
  });

  it('answers the queries of the view asked alone, the period before when one is given', () => {
    const tokens = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(Object.keys(tokens).sort()).toEqual(['branchOptions', 'byBranch', 'byEntrypoint', 'byProject', 'byVersion', 'chartByDay', 'chartByWeek', 'modelOptions', 'projectOptions', 'tilesByDay', 'totals']);
    const activity = runNamedQueries(index, short, ctx, undefined, { previous: before, view: 'activity' });
    expect(Object.keys(activity).sort()).toEqual(['branchOptions', 'days', 'hours', 'modelOptions', 'projectOptions']);
    const previous = { from: START + 2 * DAY_MS, to: START + 3 * DAY_MS };
    expect(runNamedQueries(index, short, ctx, undefined, { previous, view: 'tokens' }).previousTotals![0]!.calls).toBe(1);
    expect(runNamedQueries(index, short, ctx, undefined, { view: 'tokens' })).not.toHaveProperty('previousTotals');
  });

  it('answers the share image with its totals, bars, rankings and days, and no filter option', () => {
    const share = runNamedQueries(index, short, ctx, { models: ['claude-opus-5-5'] }, { previous: before, view: 'share' });
    expect(Object.keys(share).sort()).toEqual(['byBranch', 'byProject', 'chartByDay', 'chartByWeek', 'days', 'totals']);
    expect(share.totals![0]!.calls).toBe(2);
    expect(share.days!.map(row => [row.bucket, row.calls])).toEqual([['2026-10-01', 1], ['2026-10-03', 1]]);
  });

  it('answers Insights with the input per day or week, who spends it and the filter options', () => {
    const insights = runNamedQueries(index, short, ctx, undefined, { previous: before, view: 'insights' });
    expect(Object.keys(insights).sort()).toEqual(['branchOptions', 'byAgent', 'cacheByDay', 'modelOptions', 'projectOptions']);
    expect(insights.cacheByDay).toEqual([{ bucket: '2026-10-01', cacheRead: 10, cacheWrite: 6, input: 4 }, { bucket: '2026-10-03', cacheRead: 5, cacheWrite: 3, input: 2 }]);
    expect(insights.byAgent).toEqual([{ cacheRead: 15, cacheWrite: 9, cost: expect.any(Number), input: 6, key: '', output: 21, splitKey: '' }]);
    const weekly = runNamedQueries(index, long, ctx, undefined, { view: 'insights' });
    expect(weekly).not.toHaveProperty('cacheByDay');
    expect(weekly.cacheByWeek!.reduce((sum, row) => sum + row.input!, 0)).toBe(4);
    const sonnet = runNamedQueries(index, short, ctx, { models: ['claude-sonnet-5-5'] }, { view: 'insights' });
    expect(sonnet.cacheByDay!.map(row => row.input)).toEqual([2]);
    expect(sonnet.byAgent!.map(row => row.input)).toEqual([2]);
    expect(sonnet.modelOptions).toEqual(insights.modelOptions);
  });

  it('answers Tools with its tiles\' sums, what ran under each skill and the filter options', () => {
    const call = (ts: number, model: string, extra: Partial<UsageRecord>): UsageRecord => ({ ...rec(ts, model), format: QUALITY_FORMAT, sessionId: 's', ...extra });
    const tools = createRecordIndex([
      call(START - 1.5 * DAY_MS, 'claude-opus-5-5', { linesAdded: 1 }),
      call(START, 'claude-opus-5-5', { context: { Bash: { chars: 1, images: 0, results: 2 } }, errors: { Bash: { failed: 1 } }, linesAdded: 5, linesRemoved: 2, promptId: 'p1', skill: 'commit', tools: { Bash: 2 } }),
      call(START + 60_000, 'claude-sonnet-5-5', { interrupted: true, promptId: 'p2', tools: { Read: 1 } }),
    ]);
    const asked = { previous: before, view: 'tools' } as const;
    const answers = runNamedQueries(tools, short, ctx, undefined, asked);
    expect(Object.keys(answers).sort()).toEqual(['branchOptions', 'bySkill', 'modelOptions', 'previousToolTotals', 'projectOptions', 'toolTilesByDay', 'toolTotals']);
    expect(answers.toolTotals).toEqual([{ calls: 2, interrupted: 1, linesAdded: 5, linesRemoved: 2, toolCalls: 3, toolErrors: 1, toolResults: 2, uncovered: 0 }]);
    expect(answers.previousToolTotals).toMatchObject([{ calls: 1, linesAdded: 1 }]);
    expect(answers.toolTilesByDay).toMatchObject([{ bucket: '2026-10-01', toolCalls: 3 }]);
    expect(answers.bySkill!.map(row => [row.key, row.prompts, row.output])).toEqual([['', 1, 7], ['commit', 1, 7]]);

    const sonnet = runNamedQueries(tools, short, ctx, { models: ['claude-sonnet-5-5'] }, asked);
    expect(sonnet.toolTotals).toMatchObject([{ calls: 1, toolCalls: 1, toolErrors: 0 }]);
    expect(sonnet.previousToolTotals).toEqual([]);
    expect(sonnet.bySkill!.map(row => row.key)).toEqual(['']);
    expect(sonnet.modelOptions).toEqual(answers.modelOptions);

    const weekly = runNamedQueries(tools, long, ctx, undefined, { view: 'tools' });
    expect(weekly).not.toHaveProperty('toolTilesByDay');
    expect(weekly).not.toHaveProperty('previousToolTotals');
    expect(weekly.toolTilesByWeek!.reduce((sum, row) => sum + row.toolCalls!, 0)).toBe(3);
  });

  it('answers only the queries no view claims when none is named', () => {
    expect(runNamedQueries(index, short, ctx)).toEqual({});
    const queries = {
      free: { query: { measures: ['calls'] } },
      owned: { query: { measures: ['calls'] }, views: ['tokens'] },
    } as const;
    expect(Object.keys(runNamedQueries(index, short, ctx, undefined, { queries }))).toEqual(['free']);
  });

  it('gives a sparkline per day up to 62 days, per week past that', () => {
    expect(runNamedQueries(index, short, ctx, undefined, TOKENS)).not.toHaveProperty('tilesByWeek');
    const answers = runNamedQueries(index, long, ctx, undefined, TOKENS);
    expect(answers).not.toHaveProperty('tilesByDay');
    expect(answers.tilesByWeek!.length).toBeGreaterThan(0);
  });

  it('reads the calendar days from every stored day, under the filter', () => {
    const answers = runNamedQueries(index, { from: START + 2 * DAY_MS, to: START + 3 * DAY_MS }, ctx, { models: ['claude-opus-5-5'] }, { view: 'activity' });
    expect(answers.days!.map(row => [row.bucket, row.calls, row.input])).toEqual([['2026-10-01', 1, 2], ['2026-10-03', 1, 2]]);
    expect(answers.hours!.map(row => [row.bucket, row.output])).toEqual([['5-12', 7]]);
  });

  it('gives the hour grid the whole local days of the range, as the calendar counts them', () => {
    // From the middle of 1 Oct to the middle of 3 Oct: the calls earlier and later on those days count.
    const answers = runNamedQueries(index, { from: START + 3_600_000, to: START + 2 * DAY_MS - 3_600_000 }, ctx, undefined, { view: 'activity' });
    expect(answers.hours!.map(row => [row.bucket, row.calls])).toEqual([['3-12', 2], ['5-12', 1]]);
  });

  it('answers a query marked unfiltered over every call', () => {
    const queries = {
      all: { query: { by: 'model', measures: ['calls'] }, unfiltered: true },
      some: { query: { by: 'model', measures: ['calls'] } },
    } as const;
    const answers = runNamedQueries(index, { from: START - DAY_MS, to: START + 5 * DAY_MS }, ctx, { models: ['claude-sonnet-5-5'] }, { queries }) as Record<string, { calls: number; key: string }[]>;
    expect(answers.all!.map(row => [row.key, row.calls])).toEqual([['claude-opus-5-5', 2], ['claude-sonnet-5-5', 1]]);
    expect(answers.some!.map(row => [row.key, row.calls])).toEqual([['claude-sonnet-5-5', 1]]);
  });

  it('leaves out the daily answer for a range too long for a bar per day', () => {
    const answers = runNamedQueries(index, long, ctx, undefined, TOKENS);
    expect(answers).not.toHaveProperty('chartByDay');
    expect(answers.chartByWeek).toHaveLength(2);
  });
});

describe('runNamedQueries for the lists and a project page', () => {
  const call = (hour: number, cwd: string, extra: Partial<UsageRecord> = {}): UsageRecord => ({ ...rec(START + hour * 3_600_000, 'claude-opus-5-5'), cwd, ...extra });
  const APP = 'S:\\Dev\\app';
  const OTHER = 'S:\\Dev\\other';
  const lists = createRecordIndex([
    call(0, APP, { gitBranch: 'main', sessionId: 'a' }),
    call(1, APP, { gitBranch: 'fix', model: 'claude-sonnet-5-5', sessionId: 'b' }),
    call(2, APP),
    call(3, OTHER, { gitBranch: 'main', sessionId: 'c' }),
  ]);
  const range = { from: START - DAY_MS, to: START + DAY_MS };
  const page = textKey('s:\\Dev\\app');

  it('lists every conversation of the range, none for the calls without a session', () => {
    const { conversationList, ...rest } = runNamedQueries(lists, range, ctx, undefined, { view: 'conversations' });
    expect(conversationList!.map(row => row.key)).toEqual(['a', 'b', 'c']);
    expect(conversationList![0]).toMatchObject({ branch: 'main', calls: 1, firstCall: START, lastCall: START, models: ['claude-opus-5-5'], subagentTokens: 0 });
    // Without a title there is no name.
    expect(conversationList![0]).not.toHaveProperty('name');
    expect(Object.keys(rest).sort()).toEqual(['branchOptions', 'modelOptions', 'projectOptions']);
  });

  it('lists every project of the range with its conversations, active days and last call', () => {
    const { projectList } = runNamedQueries(lists, range, ctx, undefined, { view: 'projects' });
    expect(projectList!.map(row => [row.name, row.conversations, row.activeDays, row.lastCall]).sort()).toEqual([
      ['app', 2, 1, START + 2 * 3_600_000],
      ['other', 1, 1, START + 3 * 3_600_000],
    ]);
  });

  it('keeps every answer of a project page to its project, the options included', () => {
    const answers = runNamedQueries(lists, range, ctx, { projects: [textKey('s:\\Dev\\other')] }, { page, previous: range, view: 'project' });
    expect(answers.totals![0]!.calls).toBe(3);
    expect(answers.previousTotals![0]!.calls).toBe(3);
    expect(answers.activeDays).toEqual([{ activeDays: 1 }]);
    expect(answers.conversationList!.map(row => row.key)).toEqual(['a', 'b']);
    expect(answers.lastByBranch!.map(row => [row.name, row.lastCall]).sort()).toEqual([[undefined, START + 2 * 3_600_000], ['fix', START + 3_600_000], ['main', START]].sort());
    expect(answers.branchOptions!.filter(row => row.key).map(row => row.name).sort()).toEqual(['fix', 'main']);
    expect(answers.modelOptions!.map(row => [row.key, row.input])).toEqual([['claude-opus-5-5', 4], ['claude-sonnet-5-5', 2]]);
    expect(answers).not.toHaveProperty('projectOptions');
  });

  it('filters a project page by model and branch, its options left whole', () => {
    const answers = runNamedQueries(lists, range, ctx, { models: ['claude-sonnet-5-5'] }, { page, view: 'project' });
    expect(answers.totals![0]!.calls).toBe(1);
    expect(answers.conversationList!.map(row => row.key)).toEqual(['b']);
    expect(answers.modelOptions).toHaveLength(2);
  });
});

describe('summaryUsage', () => {
  /** Thursday noon; without a reading the weekly window runs from Monday 00:00. */
  const now = Date.parse('2026-10-08T12:00:00Z');
  const call = (ts: string, sessionId: string): UsageRecord => ({ ...rec(Date.parse(ts), 'claude-opus-5-5'), sessionId });
  const calls = createRecordIndex([
    call('2026-09-01T09:00:00Z', 'a'),
    call('2026-09-29T09:00:00Z', 'b'),
    // In the week before, after the three and a half days elapsed in this one.
    call('2026-10-02T09:00:00Z', 'c'),
    call('2026-10-06T09:00:00Z', 'd'),
    call('2026-10-06T10:00:00Z', 'd'),
    call('2026-10-08T09:00:00Z', 'e'),
  ]);

  it('reads this weekly window by day and the same span of the one before', () => {
    const { previous, range, week } = summaryUsage(calls, now, ctx);
    expect(range).toEqual({ from: Date.parse('2026-10-05T00:00:00Z'), to: Date.parse('2026-10-12T00:00:00Z') });
    expect(previous).toEqual({ from: Date.parse('2026-09-28T00:00:00Z'), to: Date.parse('2026-10-01T12:00:00Z') });
    expect(week.totals).toEqual([{ cacheRead: 15, cacheWrite: 9, conversations: 2, input: 6, output: 21 }]);
    expect(week.previousTotals).toEqual([{ cacheRead: 5, cacheWrite: 3, conversations: 1, input: 2, output: 7 }]);
    expect(week.tilesByDay!.map(row => [row.bucket, row.output, row.conversations])).toEqual([['2026-10-06', 14, 1], ['2026-10-08', 7, 1]]);
  });

  it('sums the last 4 weeks and lists every stored day with a call', () => {
    const { days, fourWeeks } = summaryUsage(calls, now, ctx);
    expect(fourWeeks).toEqual([{ cacheRead: 25, cacheWrite: 15, calls: 5, input: 10, output: 35, toolErrors: 0, toolResults: 0, uncovered: 5 }]);
    expect(days).toEqual(['2026-09-01', '2026-09-29', '2026-10-02', '2026-10-06', '2026-10-08']);
  });

  it('sums the last 4 weeks per model too, for Browse', () => {
    const index = createRecordIndex([call('2026-09-01T09:00:00Z', 'a'), call('2026-10-06T09:00:00Z', 'b'), { ...call('2026-10-07T09:00:00Z', 'c'), model: 'claude-sonnet-5-6' }]);
    const { fourWeeks, models } = summaryUsage(index, now, ctx);
    expect(models.map(row => [row.key, row.calls, row.input])).toEqual([['claude-opus-5-5', 1, 2], ['claude-sonnet-5-6', 1, 2]]);
    expect(fourWeeks).toMatchObject([{ calls: 2, input: 4 }]);
    expect(summaryUsage(createRecordIndex([]), now, ctx).models).toEqual([]);
  });

  it('lists a day in the time zone of the dashboard', () => {
    const late = createRecordIndex([call('2026-10-05T23:30:00Z', 'a'), call('2026-10-06T21:00:00Z', 'a'), call('2026-10-06T22:30:00Z', 'a')]);
    expect(summaryUsage(late, now, { ...ctx, timeZone: 'Europe/Paris' }).days).toEqual(['2026-10-06', '2026-10-07']);
  });

  it('lists each day once across a clock change east of UTC', () => {
    const daysOf = (...times: string[]) => summaryUsage(createRecordIndex(times.map(ts => call(ts, 'a'))), now, { ...ctx, timeZone: 'Australia/Sydney' }).days;
    // Clocks go forward on October 4th: the third call is at 23:30 on the 3rd.
    expect(daysOf('2026-10-02T02:00:00Z', '2026-10-03T02:00:00Z', '2026-10-03T13:30:00Z', '2026-10-04T02:00:00Z')).toEqual(['2026-10-02', '2026-10-03', '2026-10-04']);
    // Clocks go back on April 5th: the second call is at 00:30 on the 5th.
    expect(daysOf('2026-04-04T02:00:00Z', '2026-04-04T13:30:00Z')).toEqual(['2026-04-04', '2026-04-05']);
  });

  it('counts the projects of the last 4 weeks and lists the 3 latest conversations, over every call', () => {
    // The first call is older than the 4 weeks: its project is not counted.
    const spread = createRecordIndex([
      { ...call('2026-09-01T09:00:00Z', 'a'), cwd: '/old' },
      { ...call('2026-09-29T09:00:00Z', 'b'), cwd: '/one' },
      { ...call('2026-10-06T09:00:00Z', 'c'), cwd: '/one' },
      { ...call('2026-10-07T09:00:00Z', 'd'), cwd: '/two' },
    ]);
    const { projects, recent } = summaryUsage(spread, now, { ...ctx, titles: { d: { title: 'Fix it' } } });
    expect(projects).toBe(2);
    expect(recent.map(conversation => [conversation.sessionId, conversation.title, conversation.project.name])).toEqual([['d', 'Fix it', 'two'], ['c', undefined, 'one'], ['b', undefined, 'one']]);
  });

  it('gives the first tip of this week and the number of those of the last 4 weeks, over every call', () => {
    // A rewrite after a pause in the week before: $2.88 at 5 minutes' price. This week's switches models: $1.44.
    const write = (ts: string, sessionId: string, model = 'claude-opus-5-5') => ({ ...call(ts, sessionId), cacheRead: 0, cacheWrite5m: 600_000, model });
    const index = createRecordIndex([
      write('2026-09-29T09:00:00Z', 'b'),
      write('2026-09-29T11:00:00Z', 'b'),
      write('2026-10-06T09:00:00Z', 'd'),
      write('2026-10-06T09:01:00Z', 'd', 'claude-sonnet-5-6'),
    ]);
    const { lever, tips } = summaryUsage(index, now, ctx);
    expect(lever).toMatchObject({ conversation: { sessionId: 'd' }, count: 1, kind: 'switches' });
    expect(tips).toBe(2);
  });

  it('has nothing to say without a call', () => {
    const summed = summaryUsage(createRecordIndex([]), now, ctx);
    const { days, fourWeeks, projects, recent, tips, week } = summed;
    expect([days, fourWeeks, projects, recent, tips, week.totals]).toEqual([[], [], 0, [], 0, []]);
    expect(summed).not.toHaveProperty('lever');
  });
});
