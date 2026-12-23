import { describe, expect, it } from 'vitest';

import type { ToolUseOptions } from './toolUse.ts';
import type { ToolContext, UsageRecord } from './types.ts';
import type { UsageFilter } from './usageQuery.ts';

import { DAY_MS } from './calibration.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { createRecordIndex, indexOf } from './recordIndex.ts';
import { buildToolUse, SKILLS_SHOWN } from './toolUse.ts';
import { runQuery } from './usageQuery.ts';

const START = Date.parse('2026-10-05T10:00:00Z');
const RANGE = { from: START, to: START + DAY_MS };
const ctx = { resets: [], timeZone: 'UTC', titles: {} };

let keys = 0;
/** A call read with the quality fields, `minute` minutes into the range. */
function rec(minute: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', format: QUALITY_FORMAT, input: 0, key: `k${++keys}`, model: 'claude-opus-5-5', output: 100, project: 'p', sessionId: 's1', ts: new Date(START + minute * 60_000).toISOString(), ...extra };
}

/** The results back of one tool. */
const back = (results: number): ToolContext => ({ chars: 10, images: 0, results });

const toolUseOf = (records: UsageRecord[], options?: ToolUseOptions) => buildToolUse(createRecordIndex(records), RANGE, options);

describe('buildToolUse per tool', () => {
  it('counts each tool\'s calls, results and failures by reason, most called first, an MCP server\'s tools as one', () => {
    const { tools } = toolUseOf([
      rec(0, { context: { Bash: back(2), Read: back(1) }, errors: { Bash: { blocked: 1 } }, tools: { Bash: 2, Read: 1 } }),
      rec(1, { context: { Bash: back(1) }, errors: { Bash: { rejected: 1 } }, tools: { Bash: 1 } }),
      rec(2, {
        context: { mcp__playwright__browser_click: back(1), mcp__playwright__browser_type: back(1) },
        errors: { mcp__playwright__browser_click: { failed: 1 }, mcp__playwright__browser_type: { failed: 1 } },
        tools: { mcp__playwright__browser_click: 1, mcp__playwright__browser_type: 1 },
      }),
    ]);
    expect(tools.map(({ name, calls, errors, results }) => ({ name, calls, errors, results }))).toEqual([
      { name: 'Bash', calls: 3, errors: { blocked: 1, rejected: 1 }, results: 3 },
      { name: 'MCP playwright', calls: 2, errors: { failed: 2 }, results: 2 },
      { name: 'Read', calls: 1, errors: {}, results: 1 },
    ]);
  });

  it('counts every call, but results and failures over the calls with the quality fields only, and no result still awaited', () => {
    const { tools } = toolUseOf([
      rec(0, { context: { Bash: back(1) }, errors: { Bash: { failed: 1 } }, format: undefined, tools: { Bash: 1 } }),
      rec(1, { context: { Bash: back(1) }, tools: { Bash: 2 } }),
      rec(2, { tools: { Bash: 1 } }),
    ]);
    expect(tools).toMatchObject([{ name: 'Bash', calls: 4, errors: {}, results: 1 }]);
  });

  it('gives reasons that sum to the failures of the range, under the filter too', () => {
    const records = [
      rec(0, { context: { Bash: back(3), Edit: back(1) }, errors: { Bash: { blocked: 1, failed: 2 }, Edit: { invalid: 1 } }, tools: { Bash: 3, Edit: 1 } }),
      rec(1, { context: { Read: back(2) }, errors: { Read: { missing: 1 } }, model: 'claude-sonnet-5-5', tools: { Read: 2 } }),
      rec(2, { context: { Read: back(1) }, errors: { Read: { timeout: 1 } }, format: undefined, tools: { Read: 1 } }),
    ];
    const index = createRecordIndex(records);
    for (const filter of [undefined, { models: ['claude-sonnet-5-5'] }] satisfies (undefined | UsageFilter)[]) {
      const sum = buildToolUse(index, RANGE, { filter }).tools.flatMap(tool => Object.values(tool.errors)).reduce((a, b) => a + b, 0);
      const [totals] = runQuery(index, RANGE, { measures: ['toolErrors'] }, filter, ctx);
      expect(sum).toBe(totals!.toolErrors);
      expect(sum).toBe(filter ? 1 : 5);
    }
  });
});

describe('buildToolUse output', () => {
  const records = [
    rec(0, { output: 1000, thinking: 400, toolInput: { Bash: 100, Read: 300 }, tools: { Bash: 1, Read: 1 } }),
    rec(1, { model: 'claude-sonnet-5-5', output: 500, thinking: 100, tools: {} }),
    // Read before tool calls were kept.
    rec(2, { format: undefined, output: 300 }),
  ];
  const index = createRecordIndex(records);
  const { output, tools } = buildToolUse(index, RANGE);
  const [totals] = runQuery(index, RANGE, { measures: ['costOutput', 'output'] }, undefined, ctx);

  it('splits the output into thinking, reply text, tool calls and untracked, which sum to the range\'s output and its price', () => {
    expect([output.thinking.tokens, output.reply.tokens, output.tool.tokens, output.untracked.tokens]).toEqual([500, 400, 600, 300]);
    const parts = Object.values(output);
    expect(parts.reduce((sum, part) => sum + part.tokens, 0)).toBe(totals!.output);
    expect(parts.reduce((sum, part) => sum + part.cost, 0)).toBeCloseTo(totals!.costOutput!, 10);
  });

  it('gives each tool its part of the output of the tool calls', () => {
    expect(tools.reduce((sum, tool) => sum + tool.output, 0)).toBe(output.tool.tokens);
    expect(tools.reduce((sum, tool) => sum + tool.cost, 0)).toBeCloseTo(output.tool.cost, 10);
    const [bash, read] = [tools.find(tool => tool.name === 'Bash')!, tools.find(tool => tool.name === 'Read')!];
    expect(read.output).toBeGreaterThan(bash.output);
    expect(read.cost / read.output).toBeCloseTo(bash.cost / bash.output, 10);
  });
});

describe('buildToolUse shell commands', () => {
  const kindsOf = (records: UsageRecord[]) => toolUseOf(records).commands.map(({ calls, errors, kind, results }) => ({ calls, errors, kind, results }));

  it('counts the commands of each kind, with the results and failures of a call of that kind alone', () => {
    expect(kindsOf([
      rec(0, { commands: { git: 2 }, context: { Bash: back(2) }, errors: { Bash: { failed: 1 } }, tools: { Bash: 2 } }),
    ])).toEqual([{ calls: 2, errors: 1, kind: 'git', results: 2 }]);
  });

  it('counts the commands of a call of two kinds, but neither its results nor its failures', () => {
    expect(kindsOf([
      rec(0, { commands: { git: 1, test: 2 }, context: { Bash: back(3) }, errors: { Bash: { failed: 2 } }, tools: { Bash: 3 } }),
    ])).toEqual([{ calls: 2, errors: 0, kind: 'test', results: 0 }, { calls: 1, errors: 0, kind: 'git', results: 0 }]);
  });

  it('sums both shells of one call, and no other tool\'s results', () => {
    expect(kindsOf([
      rec(0, { commands: { test: 2 }, context: { Bash: back(1), PowerShell: back(1), Read: back(4) }, errors: { PowerShell: { failed: 1 }, Read: { missing: 3 } }, tools: { Bash: 1, PowerShell: 1, Read: 4 } }),
    ])).toEqual([{ calls: 2, errors: 1, kind: 'test', results: 2 }]);
  });

  it('counts a command without its result yet, but no result for it', () => {
    expect(kindsOf([
      rec(0, { commands: { build: 2 }, context: { Bash: back(1) }, tools: { Bash: 2 } }),
      rec(1, { commands: { build: 1 }, tools: { Bash: 1 } }),
    ])).toEqual([{ calls: 3, errors: 0, kind: 'build', results: 1 }]);
  });

  it('gives a share of failures from 20 results', () => {
    const git = (results: number) => Array.from({ length: results }, (_, i) => rec(i, { commands: { git: 1 }, context: { Bash: back(1) }, errors: i < 5 ? { Bash: { failed: 1 } } : undefined, tools: { Bash: 1 } }));
    expect(toolUseOf(git(19)).commands[0]).not.toHaveProperty('share');
    expect(toolUseOf(git(20)).commands[0]).toMatchObject({ errors: 5, results: 20, share: 0.25 });
  });
});

describe('buildToolUse calls per prompt', () => {
  /** The `count` calls of a prompt the user started. */
  const prompt = (promptId: string, count: number, minute = 0) => Array.from({ length: count }, () => rec(minute, { promptId }));
  /** The sizes are told by the bands: one share each of 1, 2–5, 6–10, 11–25, 26–50, 51–100 and over 100. */
  const sharesOf = (records: UsageRecord[], options?: ToolUseOptions) => toolUseOf(records, options).prompts.bands.map(band => band.count);

  it('spreads the prompts over the bands, each with its share of the prompts and of their calls', () => {
    const sizes = [1, 5, 6, 11, 26, 51, 101];
    const { bands, count, median } = toolUseOf(sizes.flatMap((size, i) => prompt(`p${i}`, size))).prompts;
    expect(count).toBe(7);
    expect(median).toBe(11);
    expect(bands.map(band => band.count)).toEqual(sizes.map(() => 1 / 7));
    expect(bands.map(band => band.sum)).toEqual(sizes.map(size => size / 201));
  });

  it('counts a prompt\'s subagent calls and those outside the range, but no turn Claude Code started', () => {
    const records = [
      rec(-60, { promptId: 'p1' }),
      rec(0, { promptId: 'p1' }),
      rec(1, { promptId: 'p1', sidechain: true }),
      rec(2, { auto: true, promptId: 'p2' }),
      rec(3, { promptId: 'p2', sidechain: true }),
      // Its own calls of the range are a subagent's: Tokens counts it in no prompt.
      rec(-30, { promptId: 'p3' }),
      rec(4, { promptId: 'p3', sidechain: true }),
    ];
    const index = createRecordIndex(records);
    const { prompts } = buildToolUse(index, RANGE);
    expect(prompts.count).toBe(1);
    // One prompt of 3 calls: the 2–5 band.
    expect(prompts.bands.map(band => band.count)).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect(prompts.median).toBe(3);
    expect(prompts.count).toBe(runQuery(index, RANGE, { measures: ['prompts'] }, undefined, ctx)[0]!.prompts);
  });

  it('counts the prompts a filter matches, each with all its calls', () => {
    const records = [
      rec(0, { model: 'claude-sonnet-5-5', promptId: 'p1' }),
      ...prompt('p1', 5),
      ...prompt('p2', 2),
    ];
    const filter = { models: ['claude-sonnet-5-5'] };
    expect(sharesOf(records, { filter })).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(toolUseOf(records, { filter }).prompts.count).toBe(1);
  });

  it('counts as many prompts as the prompts measure', () => {
    const index = createRecordIndex([...prompt('p1', 3), ...prompt('p2', 1), rec(5), rec(6, { auto: true, promptId: 'p3' })]);
    expect(buildToolUse(index, RANGE).prompts.count).toBe(runQuery(index, RANGE, { measures: ['prompts'] }, undefined, ctx)[0]!.prompts);
  });

  it('gives the 90th percentile from 10 prompts, and nothing without a prompt', () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => prompt(`p${i}`, i + 1)).flat();
    expect(toolUseOf(many(9)).prompts.p90).toBeUndefined();
    expect(toolUseOf(many(10)).prompts.p90).toBeCloseTo(9.1);
    const none = toolUseOf([rec(0)]).prompts;
    expect([none.count, none.median, none.p90, none.previousMedian]).toEqual([0, undefined, undefined, undefined]);
  });

  it('gives the median of the period before, under the same filter', () => {
    const before = -2 * 24 * 60;
    const records = [...prompt('old', 4, before), ...prompt('older', 8, before), rec(before, { model: 'claude-sonnet-5-5', promptId: 'sonnet' }), ...prompt('now', 2)];
    const previous = { from: RANGE.from - 3 * DAY_MS, to: RANGE.from };
    expect(toolUseOf(records, { previous }).prompts).toMatchObject({ median: 2, previousMedian: 4 });
    expect(toolUseOf(records, { filter: { models: ['claude-sonnet-5-5'] }, previous }).prompts.previousMedian).toBe(1);
    expect(toolUseOf(records).prompts.previousMedian).toBeUndefined();
  });
});

describe('buildToolUse skills and commands', () => {
  it('counts a prompt once over the skills after the largest ones, the largest by each unit', () => {
    // Skill n takes n tokens: the eight largest are 3 to 10, so 1 and 2 are the rest.
    const listed = Array.from({ length: SKILLS_SHOWN }, (_, n) => rec(n, { output: n + 3, promptId: `p${n}`, skill: `/s${n + 3}` }));
    const rest = [rec(20, { output: 2, promptId: 'shared', skill: '/s2' }), rec(21, { output: 1, promptId: 'shared', skill: '/s1' })];
    const { restPrompts } = toolUseOf([...listed, ...rest, rec(30, { output: 500, promptId: 'none' })]);
    expect(restPrompts).toEqual({ cost: 1, tokens: 1 });

    // Cache reads weigh more in tokens than in dollars: /reader is listed by tokens and left to the rest by cost.
    const reader = rec(22, { cacheRead: 20, output: 0, promptId: 'shared', skill: '/reader' });
    expect(toolUseOf([...listed, rest[0]!, reader]).restPrompts).toEqual({ cost: 1, tokens: 2 });
  });

  it('has no rest with no more skills than are listed', () => {
    expect(toolUseOf([rec(0, { promptId: 'p1', skill: '/one' })]).restPrompts).toEqual({ cost: 0, tokens: 0 });
  });
});

describe('buildToolUse', () => {
  it('counts the prompts of records added to an index it already read', () => {
    const records = [rec(0, { promptId: 'p1' })];
    // indexOf, not createRecordIndex: the second index extends the first and is handed what it worked out.
    const medianOf = (input: UsageRecord[]) => buildToolUse(indexOf(input), RANGE).prompts.median;
    expect(medianOf(records)).toBe(1);
    expect(medianOf([...records, rec(1, { promptId: 'p1' })])).toBe(2);
  });

  it('is empty without a call', () => {
    const { commands, output, tools } = toolUseOf([]);
    expect([commands, tools]).toEqual([[], []]);
    expect(Object.values(output)).toEqual(Array.from({ length: 4 }, () => ({ cost: 0, tokens: 0 })));
  });
});
