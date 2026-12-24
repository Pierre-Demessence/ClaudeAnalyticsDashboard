// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { RangeContext } from './range.ts';

import { streaks } from './streaks.ts';

/** Wednesday 9 Dec 2026. */
const ctx: RangeContext = { now: Date.parse('2026-12-09T12:00:00Z'), resets: [], timeZone: 'UTC' };

describe('streaks', () => {
  const over = (days: string[], ...blocked: string[]) => streaks(days, blocked.map(day => ({ day, until: `${day}T20:00:00Z` })), ctx);

  it('goes on over the days the weekly limit took, and counts them', () => {
    const days = ['2026-12-04', '2026-12-05', '2026-12-08', '2026-12-09'];
    expect(over(days).current).toEqual({ days: 2, from: '2026-12-08', to: '2026-12-09' });
    expect(over(days, '2026-12-06', '2026-12-07')).toEqual({ current: { days: 6, from: '2026-12-04', to: '2026-12-09' }, longest: { days: 6, from: '2026-12-04', to: '2026-12-09' } });
    expect(over(days, '2026-12-06').current?.days).toBe(2);
  });

  it('stays current while the limit still holds', () => {
    expect(over(['2026-12-06', '2026-12-07'], '2026-12-08', '2026-12-09').current).toEqual({ days: 4, from: '2026-12-06', to: '2026-12-09' });
  });

  it('never starts on a blocked day', () => {
    expect(over([], '2026-12-08')).toEqual({ current: undefined, longest: undefined });
    expect(over(['2026-12-09'], '2026-12-08').current?.days).toBe(1);
  });
});
