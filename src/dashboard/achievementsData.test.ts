import { describe, expect, it } from 'vitest';

import type { Achievement } from '@/core/achievements';

import { HOUR_MS } from '@/core/calibration';
import { highestTier, trackRow } from '@/dashboard/achievementsData';

const ctx = { now: Date.parse('2026-12-24T12:00:00Z'), timeZone: 'UTC' };
const row = (track: Achievement) => trackRow(track, ctx);

describe('trackRow', () => {
  it('says when the tier was reached, what the next takes and how close the figure is to it', () => {
    expect(row({ id: 'tokens', since: '2026-11-11', tier: 3, value: 35.6e9 })).toMatchObject({ name: 'Tokens', next: 'Platinum at 100bn', reached: 'Gold since 11 Nov', share: 0.356, value: '35.6bn' });
  });

  it('gives the year of a tier reached before this one', () => {
    expect(row({ id: 'tokens', since: '2025-03-03', tier: 1, value: 2e8 }).reached).toBe('Bronze since 3 Mar 2025');
  });

  it('shows the first goal without a tier', () => {
    expect(row({ id: 'projects', tier: 0, value: 2 })).toMatchObject({ next: 'Bronze at 3', reached: 'No tier yet', value: '2' });
  });

  it('shows no goal at diamond, with a full ring', () => {
    const diamond = row({ id: 'streak', since: '2026-10-01', tier: 5, value: 412 });
    expect(diamond).toMatchObject({ reached: 'Diamond since 1 Oct', share: 1, value: '412 days' });
    expect(diamond).not.toHaveProperty('next');
  });

  it.each([
    [{ id: 'activeDays', tier: 4, value: 702 }, '702 days', 'Diamond at 1,000 days'],
    [{ id: 'nights', tier: 0, value: 0 }, '0 nights', 'Bronze at 1 night'],
    [{ id: 'conversations', tier: 4, value: 18_400 }, '18,400', 'Diamond at 20,000'],
    [{ id: 'conversationHours', tier: 1, value: 1.4 * HOUR_MS }, '1.4 h', 'Silver at 2 h'],
    [{ id: 'toolCalls', tier: 4, value: 4.1e6 }, '4.1m', 'Diamond at 10m'],
    [{ id: 'tokens', tier: 4, value: 1e11 }, '100bn', 'Diamond at 1tn'],
  ] as const)('words the figure of $0.id', (track, value, next) => {
    expect(row(track)).toMatchObject({ next, value });
  });

  it('rounds a figure as elsewhere while no goal is read by it', () => {
    expect(row({ id: 'dayTokens', tier: 4, value: 1_577_937_819 }).value).toBe('1.58bn');
    expect(row({ id: 'conversationHours', tier: 1, value: 1.46 * HOUR_MS }).value).toBe('1.5 h');
  });

  it('never rounds a figure up to the goal it has not reached', () => {
    expect(row({ id: 'tokens', since: '2026-11-11', tier: 1, value: 999_999_999 }).value).toBe('999m');
    expect(row({ id: 'conversationHours', tier: 0, value: HOUR_MS - 1 }).value).toBe('0.9 h');
  });
});

describe('highestTier', () => {
  const tracks = (...tiers: number[]) => ({ tracks: tiers.map(tier => ({ id: 'tokens' as const, tier, value: 0 })) });

  it('counts the tracks at the highest tier any reached', () => {
    expect(highestTier(tracks(3, 4, 4, 2, 4, 0))).toBe('3 platinum');
    expect(highestTier(tracks(1, 0))).toBe('1 bronze');
  });

  it('says nothing without a tier', () => {
    expect(highestTier(tracks(0, 0))).toBeUndefined();
    expect(highestTier(tracks())).toBeUndefined();
  });
});
