import { describe, expect, it } from 'vitest';

import { floorPercentPerDay, formatCountdown, formatDuration, formatLimitPercent, formatPercentPerDay, formatReadingPercent, formatResets, formatTokenCount, formatTokens, formatUsd, formatUsdShort } from '@/dashboard/format';

describe('formatCountdown', () => {
  const now = Date.parse('2026-10-02T12:00:00Z');
  const later = (ms: number) => now + ms;

  it('counts hours and minutes under a day', () => {
    expect(formatCountdown(later((4 * 60 + 12) * 60_000), now)).toBe('in 4 h 12 min');
    expect(formatCountdown(later(5 * 60_000), now)).toBe('in 5 min');
  });

  it('rounds up the last partial minute', () => {
    expect(formatCountdown(later(10_000), now)).toBe('in 1 min');
  });

  it('counts days and hours from a day ahead', () => {
    expect(formatCountdown(later((2 * 24 + 23) * 3_600_000), now)).toBe('in 2 d 23 h');
    expect(formatCountdown(later(5 * 86_400_000), now)).toBe('in 5 d');
  });

  it('rounds up the last partial hour', () => {
    expect(formatCountdown(later(86_400_000 + 60_000), now)).toBe('in 1 d 1 h');
  });

  it('falls back to relative wording once past', () => {
    expect(formatCountdown(later(-3 * 3_600_000), now)).toBe('3 hours ago');
  });
});

describe('formatResets', () => {
  // Local times: the dashboard shows resets in the browser's time zone.
  const now = new Date(2026, 9, 2, 12, 0).getTime();

  it('says today for a reset later today', () => {
    expect(formatResets(new Date(2026, 9, 2, 17, 50).getTime(), now)).toBe('today, 17:50');
  });

  it('names the day otherwise', () => {
    expect(formatResets(new Date(2026, 9, 7, 9, 0).getTime(), now)).toBe('Wed 7 Oct, 09:00');
  });
});

describe('formatDuration', () => {
  it('shows hours and minutes, or minutes alone', () => {
    expect(formatDuration((2 * 60 + 10) * 60_000)).toBe('2 h 10 min');
    expect(formatDuration(45 * 60_000)).toBe('45 min');
  });
});

describe('formatTokens', () => {
  // The suffix's case depends on the ICU data: "554k" in older versions, "554K" in CLDR 47.
  it('writes compact numbers with at most one decimal', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(1_540)).toMatch(/^1\.5k$/i);
    expect(formatTokens(554_000)).toMatch(/^554k$/i);
    expect(formatTokens(3_000_000)).toMatch(/^3m$/i);
  });
});

describe('formatTokenCount', () => {
  // The suffixes depend on the ICU data: "m" or "M", "bn" or "B".
  it('writes three figures from a thousand up, and the number itself under it', () => {
    expect(formatTokenCount(0)).toBe('0');
    expect(formatTokenCount(999)).toBe('999');
    expect(formatTokenCount(1000)).toMatch(/^1\.00k$/i);
    expect(formatTokenCount(3_210_000)).toMatch(/^3\.21m$/i);
    expect(formatTokenCount(24_800_000)).toMatch(/^24\.8m$/i);
    expect(formatTokenCount(1_620_000_000)).toMatch(/^1\.62bn?$/i);
  });
});

describe('formatUsd', () => {
  it('writes "$", not "US$"', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsdShort(40.4)).toBe('$40');
  });
});

describe('formatReadingPercent', () => {
  it('keeps at most one decimal', () => {
    expect(formatReadingPercent(22.6)).toBe('22.6%');
    expect(formatReadingPercent(23)).toBe('23%');
  });
});

describe('formatLimitPercent', () => {
  it('shows one decimal rounded down from 99 to under 100, never 100%', () => {
    expect(formatLimitPercent(99.6)).toBe('99.6%');
    expect(formatLimitPercent(99.96)).toBe('99.9%');
    expect(formatLimitPercent(99.999)).toBe('99.9%');
    expect(formatLimitPercent(99)).toBe('99%');
  });

  it('shows a whole number under 99 and from 100', () => {
    expect(formatLimitPercent(98.6)).toBe('99%');
    expect(formatLimitPercent(42.4)).toBe('42%');
    expect(formatLimitPercent(100)).toBe('100%');
    expect(formatLimitPercent(104.7)).toBe('105%');
  });
});

describe('formatPercentPerDay', () => {
  it('rounds to a whole number from 10, and to one decimal under 10', () => {
    expect(formatPercentPerDay(12.4)).toBe('12% a day');
    expect(formatPercentPerDay(3.44)).toBe('3.4% a day');
    expect(formatPercentPerDay(0)).toBe('0% a day');
  });
});

describe('floorPercentPerDay', () => {
  it('rounds down to what formatPercentPerDay shows', () => {
    expect(floorPercentPerDay(12.7)).toBe(12);
    expect(floorPercentPerDay(3.47)).toBe(3.4);
    expect(floorPercentPerDay(0.04)).toBe(0);
  });
});
