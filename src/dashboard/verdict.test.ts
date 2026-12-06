import { describe, expect, it } from 'vitest';

import { limitAdvice, limitVerdict, roomAdvice, statusFoot } from '@/dashboard/verdict';

const now = new Date(2026, 9, 2, 12, 0).getTime();

describe('limitVerdict', () => {
  it('says the window lasts when the typical end is under 85 %', () => {
    expect(limitVerdict({ forecast: { high: 93, low: 76, median: 84, method: 'calibrated' }, used: 40 })).toEqual({ kind: 'good' });
  });

  it('calls a median of 85 % or more tight', () => {
    expect(limitVerdict({ forecast: { high: 102, low: 80, median: 90, method: 'calibrated' }, used: 40 })).toEqual({ kind: 'tight' });
  });

  it('expects the cap from a cap time, or from a median past 100 %', () => {
    const capAt = new Date(2026, 9, 6, 14, 0).getTime();
    expect(limitVerdict({ forecast: { capAt, high: 140, low: 110, median: 120, method: 'calibrated' }, used: 40 })).toEqual({ kind: 'cap' });
    expect(limitVerdict({ forecast: { high: 130, low: 100, median: 110, method: 'typical' }, used: 40 })).toEqual({ kind: 'cap' });
  });

  it('reports a reached limit as a cap', () => {
    expect(limitVerdict({ forecast: { high: 60, low: 40, median: 50, method: 'calibrated' }, used: 100 })).toEqual({ kind: 'cap' });
  });

  it('is informational, with what to wait for, without a projection', () => {
    expect(limitVerdict({ used: 40 })).toEqual({ detail: 'The first projection comes after a few readings.', kind: 'info' });
  });
});

describe('roomAdvice', () => {
  it('rounds the room down, to one decimal under 10', () => {
    expect(roomAdvice(12.7)).toBe('Use under 12% a day to last until the reset.');
    expect(roomAdvice(3.47)).toBe('Use under 3.4% a day to last until the reset.');
  });

  it('says nothing when no room is left or it is unknown', () => {
    expect(roomAdvice(0.04)).toBeUndefined();
    expect(roomAdvice(undefined)).toBeUndefined();
  });
});

describe('limitAdvice', () => {
  const room = { kind: 'cap' as const, roomPerDay: 12.7, used: 60, usedPerDay: 19, window: 'week' as const };

  it('gives the weekly room as a bold lead, then the rest with the pace so far', () => {
    expect(limitAdvice(room)).toEqual({ lead: 'Use under 12% a day', rest: 'to last until the reset. So far: 19% a day.' });
    expect(limitAdvice({ ...room, usedPerDay: undefined })).toEqual({ lead: 'Use under 12% a day', rest: 'to last until the reset.' });
  });

  it('gives a 5-hour window the advice to slow down', () => {
    expect(limitAdvice({ ...room, window: 'fiveHour' })).toEqual({ lead: 'Slow down or switch to a lighter model.' });
  });

  it('has nothing to say when no cap is expected, the limit is reached or no room is left', () => {
    expect(limitAdvice({ ...room, kind: 'good' })).toBeUndefined();
    expect(limitAdvice({ ...room, used: 100 })).toBeUndefined();
    expect(limitAdvice({ ...room, roomPerDay: 0.04 })).toBeUndefined();
    expect(limitAdvice({ ...room, roomPerDay: undefined })).toBeUndefined();
  });
});

describe('statusFoot', () => {
  const forecast = { high: 140, low: 110, median: 120, method: 'calibrated' as const };

  it('gives the cap time, else "before the reset" for a cap without a time, else that the window lasts', () => {
    const capAt = new Date(2026, 9, 6, 14, 0).getTime();
    expect(statusFoot({ forecast: { ...forecast, capAt }, now, used: 40 })).toBe('around Tue 6 Oct, 14:00');
    expect(statusFoot({ forecast, now, used: 40 })).toBe('before the reset');
    expect(statusFoot({ forecast: { high: 70, low: 50, median: 60, method: 'calibrated' }, now, used: 40 })).toBe('lasts the window');
  });

  it('says nothing without a projection or once the limit is reached', () => {
    expect(statusFoot({ now, used: 40 })).toBeUndefined();
    expect(statusFoot({ forecast, now, used: 100 })).toBeUndefined();
  });
});
