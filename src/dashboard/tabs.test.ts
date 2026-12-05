import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultChoice, hasRange, HISTORY_TABS, rangeFromHash, tabFromHash, tabHref, TABS, useRangeChoice, useTab } from '@/dashboard/tabs';

describe('tabs', () => {
  it('lists the seven tabs in order', () => {
    expect(TABS.map(t => t.id)).toEqual(['overview', 'activity', 'costs', 'tokens', 'weeks', 'plans', 'calibration']);
  });

  it('reads a range on the four history tabs only', () => {
    expect(HISTORY_TABS).toEqual(['activity', 'costs', 'tokens', 'weeks']);
    expect(TABS.filter(t => hasRange(t.id)).map(t => t.id)).toEqual([...HISTORY_TABS]);
  });

  it('opens each history tab on its own preset', () => {
    expect(HISTORY_TABS.map(id => defaultChoice(id))).toEqual([
      { back: 0, kind: 'preset', preset: '4weeks' },
      { back: 0, kind: 'preset', preset: 'week' },
      { back: 0, kind: 'preset', preset: 'week' },
      { back: 0, kind: 'preset', preset: '3months' },
    ]);
  });
});

describe('tabFromHash', () => {
  it('defaults to overview', () => {
    expect(tabFromHash('')).toBe('overview');
    expect(tabFromHash('#')).toBe('overview');
  });

  it('reads a known tab', () => {
    expect(tabFromHash('#/activity')).toBe('activity');
    expect(tabFromHash('#/costs')).toBe('costs');
    expect(tabFromHash('#/tokens')).toBe('tokens');
    expect(tabFromHash('#/weeks')).toBe('weeks');
    expect(tabFromHash('#/plans')).toBe('plans');
    expect(tabFromHash('#calibration')).toBe('calibration');
  });

  it('falls back to overview for an unknown tab, the former ones included', () => {
    expect(tabFromHash('#/nope')).toBe('overview');
    expect(tabFromHash('#/usage')).toBe('overview');
    expect(tabFromHash('#/breakdown?range=week')).toBe('overview');
    expect(tabFromHash('#/sessions')).toBe('overview');
  });

  it('ignores the range after the tab', () => {
    expect(tabFromHash('#/activity?range=4weeks')).toBe('activity');
    expect(tabFromHash('#/tokens?from=2026-09-01&to=2026-09-30')).toBe('tokens');
  });
});

describe('rangeFromHash', () => {
  it('reads a preset, a step back and custom days', () => {
    expect(rangeFromHash('#/costs?range=3months')).toEqual({ back: 0, kind: 'preset', preset: '3months' });
    expect(rangeFromHash('#/weeks?range=week&back=2')).toEqual({ back: 2, kind: 'preset', preset: 'week' });
    expect(rangeFromHash('#/tokens?from=2026-09-01&to=2026-09-30')).toEqual({ from: '2026-09-01', kind: 'custom', to: '2026-09-30' });
  });

  it('is undefined without a range or with an invalid one', () => {
    expect(rangeFromHash('#/costs')).toBeUndefined();
    expect(rangeFromHash('#/costs?range=forever')).toBeUndefined();
    expect(rangeFromHash('#/costs?from=2026-09-30&to=2026-09-01')).toBeUndefined();
    expect(rangeFromHash('#/costs?from=2026-02-31&to=2026-03-01')).toBeUndefined();
  });
});

describe('tabHref', () => {
  const range = { back: 1, kind: 'preset', preset: '4weeks' } as const;

  it('carries the range on the tabs that read it', () => {
    expect(tabHref('activity', range)).toBe('#/activity?range=4weeks&back=1');
    expect(tabHref('weeks', { from: '2026-09-01', kind: 'custom', to: '2026-09-30' })).toBe('#/weeks?from=2026-09-01&to=2026-09-30');
  });

  it('leaves the other tabs and a missing range alone', () => {
    expect(tabHref('overview', range)).toBe('#/overview');
    expect(tabHref('calibration', range)).toBe('#/calibration');
    expect(tabHref('costs')).toBe('#/costs');
  });
});

describe('useRangeChoice', () => {
  afterEach(() => {
    location.hash = '';
  });

  it('restores the range from the hash', () => {
    location.hash = '#/costs?range=12months';
    const { result } = renderHook(() => useRangeChoice());
    expect(result.current[0]).toEqual({ back: 0, kind: 'preset', preset: '12months' });
  });

  it('writes a chosen range into the current tab hash and reads it back', () => {
    location.hash = '#/activity';
    const { result } = renderHook(() => useRangeChoice());
    act(() => result.current[1]({ back: 0, kind: 'preset', preset: 'all' }));
    expect(location.hash).toBe('#/activity?range=all');
    act(() => dispatchEvent(new HashChangeEvent('hashchange')));
    expect(result.current[0]).toEqual({ back: 0, kind: 'preset', preset: 'all' });
  });

  it('keeps the range while a tab without one is open', () => {
    location.hash = '#/weeks?range=3months';
    const { result } = renderHook(() => useRangeChoice());
    act(() => {
      location.hash = '#/plans';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[0]).toEqual({ back: 0, kind: 'preset', preset: '3months' });
    act(() => {
      location.hash = '#/costs';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[0]).toBeUndefined();
  });

  it('falls back to no range for an invalid hash', () => {
    location.hash = '#/costs?range=nope';
    const { result } = renderHook(() => useRangeChoice());
    expect(result.current[0]).toBeUndefined();
  });
});

describe('useTab', () => {
  afterEach(() => {
    location.hash = '';
  });

  it('follows hash changes', () => {
    location.hash = '#/costs';
    const { result } = renderHook(() => useTab());
    expect(result.current).toBe('costs');
    act(() => {
      location.hash = '#/calibration';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current).toBe('calibration');
  });
});
