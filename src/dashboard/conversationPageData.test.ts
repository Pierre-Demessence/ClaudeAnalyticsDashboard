import { describe, expect, it } from 'vitest';

import type { ConversationCall, ConversationPage } from '@/core/conversation';

import { barValue, conversationLanes, conversationName, conversationPlace, gridStep, groupCalls, lostShare, skillFigures, spanText, tickText, toolFigures } from '@/dashboard/conversationPageData';

const T0 = Date.parse('2026-12-08T14:02:00Z');
const MINUTE = 60_000;

/** A call of `agent` with `model`, `tokens` tokens and a cost of a millionth of them. */
const call = (i: number, tokens: number, agent = 0, model = 0): ConversationCall => [T0 + i * MINUTE, tokens, tokens / 1e6, agent, model];

function pageOf(calls: ConversationCall[], extra: Partial<ConversationPage> = {}): ConversationPage {
  return {
    agents: [{}],
    calls,
    compactions: [],
    models: ['claude-opus-5-5', 'claude-haiku-4-5'],
    project: { name: 'app', path: 's:\\Dev\\app' },
    sessionId: 's',
    skills: [],
    tools: [],
    totals: { activeMs: 0, cacheRead: 0, cacheWrite: 0, calls: calls.length, cost: 0, firstCall: T0, input: 0, lastCall: T0, output: 0, prompts: 0, uncovered: 0 },
    usual: {},
    ...extra,
  };
}

const figures = (slot: ReturnType<typeof groupCalls>[number]) => slot.agents.map(share => (share ? barValue(share) : undefined));

describe('conversationName', () => {
  it('is the title, the place then beside it, else where it ran', () => {
    const titled = pageOf([call(0, 1)], { branch: 'main', title: 'Fix it' });
    expect([conversationName(titled), conversationPlace(titled)]).toEqual(['Fix it', 'app · main']);
    const untitled = pageOf([call(0, 1)]);
    expect([conversationName(untitled), conversationPlace(untitled)]).toEqual(['app', undefined]);
  });
});

describe('conversationLanes', () => {
  const page = pageOf([call(0, 100), call(1, 200, 1, 1), call(2, 900, 2), call(3, 50, 3)], {
    agents: [{}, { runs: 2, subagent: true, type: 'Explore' }, { subagent: true, type: 'reviewer' }, { runs: 1, subagent: true }],
  });

  it('gives the main agent first, then the subagents, largest first, with their figures and families', () => {
    expect(conversationLanes(page, 'tokens').map(lane => [lane.name, lane.kind, lane.calls, lane.tokens, lane.families.map(s => s.label)])).toEqual([
      ['Main agent', 'Main agent', 1, 100, ['Opus']],
      ['reviewer', 'reviewer', 1, 900, ['Opus']],
      ['Explore × 2', 'Explore', 1, 200, ['Haiku']],
      ['Subagent × 1', 'Subagent', 1, 50, ['Opus']],
    ]);
  });
});

describe('groupCalls', () => {
  it('gives a bar per call while they fit, each with its agent\'s figure in the unit', () => {
    const page = pageOf([call(0, 100), call(1, 300, 1, 1)], { agents: [{}, { subagent: true }] });
    const slots = groupCalls(page, 'tokens', 10);
    expect(slots.map(slot => [slot.from, slot.to, slot.ms])).toEqual([[1, 1, T0], [2, 2, T0 + MINUTE]]);
    expect(slots.map(figures)).toEqual([[100, undefined], [undefined, 300]]);
    expect(barValue(groupCalls(page, 'cost', 10)[1]!.agents[1]!)).toBeCloseTo(0.0003, 12);
  });

  it('past the cap, shows consecutive calls as their average per call, by agent and model', () => {
    const page = pageOf([call(0, 100), call(1, 300), call(2, 80, 1, 1), call(3, 200, 0, 1), call(4, 10)], { agents: [{}, { subagent: true }] });
    const slots = groupCalls(page, 'tokens', 2);
    expect(slots.map(slot => [slot.from, slot.to])).toEqual([[1, 3], [4, 5]]);
    expect(slots.map(figures)).toEqual([[200, 80], [105, undefined]]);
    expect(slots[1]!.agents[0]!.parts.map(part => [part.series.label, part.sum])).toEqual([['Opus', 10], ['Haiku', 200]]);
  });

  it('marks the bar that holds a compaction', () => {
    const page = pageOf(Array.from({ length: 6 }, (_, i) => call(i, 10)), { compactions: [3] });
    expect(groupCalls(page, 'tokens', 3).map(slot => slot.compacted)).toEqual([false, true, false]);
  });

  it('never makes more bars than the cap', () => {
    const page = pageOf(Array.from({ length: 1001 }, (_, i) => call(i, 10)));
    expect(groupCalls(page, 'tokens', 350).length).toBeLessThanOrEqual(350);
    expect(groupCalls(page, 'tokens', 350).at(-1)!.to).toBe(1001);
  });
});

describe('the chart\'s scale', () => {
  it('puts the gridlines at round figures that hold the tallest bar', () => {
    for (const [tallest, step] of [[160_000, 80_000], [177_000, 100_000], [1, 0.5], [0.09, 0.05]] as const)
      expect(gridStep(tallest), String(tallest)).toBeCloseTo(step, 12);
    expect(gridStep(0)).toBe(1);
  });

  it('writes them as the unit does, small dollars with the decimals they need', () => {
    expect(tickText(80_000, 80_000, 'tokens')).toBe('80k');
    expect(tickText(0.1, 0.05, 'cost')).toBe('$0.10');
    expect(tickText(0.004, 0.002, 'cost')).toBe('$0.004');
  });
});

describe('the cards\' lines', () => {
  it('names the eight most called tools and sums the rest', () => {
    const tools = Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, calls: 20 - i, errors: {} }));
    const rows = toolFigures(tools, true);
    expect(rows).toHaveLength(9);
    expect(rows.at(-1)).toEqual({ name: '2 more tools', muted: true, value: 23 });
    expect(toolFigures(tools.slice(0, 9), true).at(-1)!.name).toBe('1 more tool');
    expect(toolFigures(tools.slice(0, 8), true)).toHaveLength(8);
  });

  it('gives a line its failures by reason, largest first, those of the rest summed', () => {
    const tools = Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, calls: 20 - i, errors: {} }));
    tools[1]!.errors = { failed: 1, timeout: 4 };
    tools[8]!.errors = { failed: 2 };
    tools[9]!.errors = { blocked: 1, failed: 1 };
    const rows = toolFigures(tools, true);
    expect(rows[1]!.failures).toEqual({ count: 5, reasons: [{ id: 'timeout', count: 4, label: 'Timed out' }, { id: 'failed', count: 1, label: 'Command failed' }] });
    expect(rows.at(-1)!.failures).toEqual({ count: 4, reasons: [{ id: 'failed', count: 3, label: 'Command failed' }, { id: 'blocked', count: 1, label: 'Blocked before running' }] });
    expect(rows.filter(row => row.failures)).toHaveLength(2);
    // Past the limit of calls without the quality fields, no line says anything of failures.
    expect(toolFigures(tools, false).filter(row => row.failures)).toEqual([]);
  });

  it('sorts the skills by the unit', () => {
    const skills = [{ name: 'commit', cost: 1, tokens: 500 }, { name: '/review', cost: 2, tokens: 100 }];
    expect(skillFigures(skills, 'tokens').map(r => r.name)).toEqual(['commit', '/review']);
    expect(skillFigures(skills, 'cost').map(r => r.name)).toEqual(['/review', 'commit']);
  });
});

describe('spanText', () => {
  it('gives one day once, the weekday apart, and two days both', () => {
    expect(spanText(T0, T0 + 117 * MINUTE, 'UTC').weekday).toBeTruthy();
    expect(spanText(T0, T0 + 117 * MINUTE, 'UTC').text).toContain('8 Dec');
    const long = spanText(T0, T0 + 2 * 24 * 60 * MINUTE, 'UTC');
    expect(long.weekday).toBeUndefined();
    expect(long.text).toContain('8 Dec');
    expect(long.until).toContain('10 Dec');
  });
});

describe('lostShare', () => {
  it('rounds down, so that the share never reads as the next grade\'s', () => {
    expect(lostShare({ letter: 'B', lost: 0.049 })).toBe('4% of the cost lost');
    expect(lostShare({ letter: 'C', lost: 0.07 })).toBe('7% of the cost lost');
    expect(lostShare({ letter: 'F', lost: 0.22 })).toBe('22% of the cost lost');
  });

  it('says nothing under 1 %, or without a grade', () => {
    expect(lostShare({ letter: 'A', lost: 0.0099 })).toBeUndefined();
    expect(lostShare(undefined)).toBeUndefined();
  });
});
