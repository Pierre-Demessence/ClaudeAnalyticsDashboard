import { describe, expect, it } from 'vitest';

import type { ConversationRow, SortId } from '@/dashboard/conversationsData';

import { shareText, sortConversations, sortedFigure, sortWay } from '@/dashboard/conversationsData';

const row = (id: string, extra: Partial<ConversationRow> = {}): ConversationRow => ({ id, name: '', activeMs: 0, calls: 0, cost: 0, models: '', project: 'app', started: 0, subagents: 0, tokens: 0, ...extra });

const ids = (rows: readonly ConversationRow[]) => rows.map(({ id }) => id);

describe('sortConversations', () => {
  it.each<[SortId, Partial<ConversationRow>, Partial<ConversationRow>]>([
    ['name', { name: 'Add the tab' }, { name: 'Fix the tab' }],
    ['models', { models: 'Haiku' }, { models: 'Opus, Haiku' }],
    ['started', { started: 1 }, { started: 2 }],
    ['active', { activeMs: 1 }, { activeMs: 2 }],
    ['calls', { calls: 1 }, { calls: 2 }],
    ['tokens', { tokens: 1 }, { tokens: 2 }],
    ['cost', { cost: 1 }, { cost: 2 }],
    ['cache', { cacheHit: 0.1 }, { cacheHit: 0.9 }],
    ['subagents', { subagents: 0.1 }, { subagents: 0.9 }],
  ])('sorts by %s both ways', (by, low, high) => {
    const rows = [row('high', high), row('low', low)];
    expect(ids(sortConversations(rows, { by, up: true }))).toEqual(['low', 'high']);
    expect(ids(sortConversations(rows.toReversed(), { by, up: false }))).toEqual(['high', 'low']);
  });

  it('puts a conversation without a cache hit under one that read nothing from it', () => {
    const rows = [row('nothing read', { cacheHit: 0 }), row('no input')];
    expect(ids(sortConversations(rows, { by: 'cache', up: true }))).toEqual(['no input', 'nothing read']);
  });

  it.each([true, false])('keeps equal rows latest first (up: %s)', (up) => {
    const rows = [row('earlier', { started: 1, tokens: 5 }), row('latest', { started: 2, tokens: 5 })];
    expect(ids(sortConversations(rows, { by: 'tokens', up }))).toEqual(['latest', 'earlier']);
  });
});

describe('sortWay', () => {
  it.each<[SortId, string, string]>([
    ['name', 'A to Z', 'Z to A'],
    ['models', 'A to Z', 'Z to A'],
    ['started', 'Oldest first', 'Latest first'],
    ['tokens', 'Smallest first', 'Largest first'],
  ])('words the two ways of %s', (by, up, down) => {
    expect([sortWay({ by, up: true }), sortWay({ by, up: false })]).toEqual([up, down]);
  });
});

describe('shareText', () => {
  it('writes nothing for none, and "<1%" under half a percent', () => {
    expect([shareText(0), shareText(0, '—'), shareText(0.0049), shareText(0.005), shareText(0.5)]).toEqual(['', '—', '<1%', '1%', '50%']);
  });
});

describe('sortedFigure', () => {
  const full = row('a', { activeMs: 10 * 60_000, cacheHit: 0.75, calls: 1200, cost: 4.6, subagents: 0.5, tokens: 4_000_000 });

  it.each<[SortId, string]>([
    ['active', '10 min'],
    ['cache', '75%'],
    ['calls', '1,200'],
    ['cost', '$4.60'],
    ['subagents', '50%'],
    ['tokens', '4.00m'],
  ])('shows the figure sorted by: %s', (by, figure) => {
    expect(sortedFigure(full, by, 'tokens')).toBe(figure);
  });

  it.each<SortId>(['name', 'models', 'started'])('shows the unit\'s figure when sorted by %s', (by) => {
    expect([sortedFigure(full, by, 'tokens'), sortedFigure(full, by, 'cost')]).toEqual(['4.00m', '$4.60']);
  });

  it('shows a dash for a figure a conversation lacks', () => {
    expect([sortedFigure(row('b'), 'cache', 'tokens'), sortedFigure(row('b'), 'subagents', 'tokens')]).toEqual(['—', '—']);
  });
});
