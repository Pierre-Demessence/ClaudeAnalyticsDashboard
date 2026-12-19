import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultChoice, hasRange, HISTORY_TABS, rangeFromHash, rangeGroupOf, tabFromHash, tabHref, TABS, useRangeChoice, useTab } from '@/dashboard/tabs';

describe('tabs', () => {
  it('lists the seven tabs in order', () => {
    expect(TABS.map(t => t.id)).toEqual(['overview', 'activity', 'costs', 'tokens', 'weeks', 'plans', 'calibration']);
  });

  it('reads a range on the four history tabs only', () => {
    expect(HISTORY_TABS).toEqual(['activity', 'costs', 'tokens', 'weeks']);
    expect(TABS.filter(t => hasRange(t.id)).map(t => t.id)).toEqual([...HISTORY_TABS]);
  });

  it('groups the usage tabs and gives Weeks its own range', () => {
    expect(HISTORY_TABS.map(id => rangeGroupOf(id))).toEqual(['usage', 'usage', 'usage', 'weeks']);
    expect(rangeGroupOf('overview')).toBeUndefined();
    expect(rangeGroupOf('plans')).toBeUndefined();
  });

  it('opens the usage tabs on Last 4 weeks and Weeks on Last 3 months', () => {
    expect(HISTORY_TABS.map(id => defaultChoice(id))).toEqual([
      { back: 0, kind: 'preset', preset: '4weeks' },
      { back: 0, kind: 'preset', preset: '4weeks' },
      { back: 0, kind: 'preset', preset: '4weeks' },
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
  const usage = { back: 1, kind: 'preset', preset: '4weeks' } as const;
  const weeks = { from: '2026-09-01', kind: 'custom', to: '2026-09-30' } as const;

  it('carries each group\'s own range on the tabs of that group', () => {
    const picked = { usage, weeks };
    expect(tabHref('activity', picked)).toBe('#/activity?range=4weeks&back=1');
    expect(tabHref('costs', picked)).toBe('#/costs?range=4weeks&back=1');
    expect(tabHref('tokens', picked)).toBe('#/tokens?range=4weeks&back=1');
    expect(tabHref('weeks', picked)).toBe('#/weeks?from=2026-09-01&to=2026-09-30');
  });

  it('never carries one group\'s range to the other\'s tabs', () => {
    expect(tabHref('weeks', { usage })).toBe('#/weeks');
    expect(tabHref('tokens', { weeks })).toBe('#/tokens');
  });

  it('leaves the other tabs and a missing range alone', () => {
    expect(tabHref('overview', { usage, weeks })).toBe('#/overview');
    expect(tabHref('calibration', { usage, weeks })).toBe('#/calibration');
    expect(tabHref('costs')).toBe('#/costs');
    expect(tabHref('costs', {})).toBe('#/costs');
  });
});

describe('useRangeChoice', () => {
  afterEach(() => {
    location.hash = '';
  });

  it('restores the range from the hash', () => {
    location.hash = '#/costs?range=12months';
    const { result } = renderHook(() => useRangeChoice());
    expect(result.current[0]).toEqual({ usage: { back: 0, kind: 'preset', preset: '12months' } });
  });

  it('restores the Weeks range into its own group', () => {
    location.hash = '#/weeks?range=12months';
    const { result } = renderHook(() => useRangeChoice());
    expect(result.current[0]).toEqual({ weeks: { back: 0, kind: 'preset', preset: '12months' } });
  });

  it('writes a chosen range into the current tab hash and reads it back', () => {
    location.hash = '#/activity';
    const { result } = renderHook(() => useRangeChoice());
    act(() => result.current[1]({ back: 0, kind: 'preset', preset: 'all' }));
    expect(location.hash).toBe('#/activity?range=all');
    act(() => dispatchEvent(new HashChangeEvent('hashchange')));
    expect(result.current[0]).toEqual({ usage: { back: 0, kind: 'preset', preset: 'all' } });
  });

  it('keeps the ranges while a tab without one is open', () => {
    location.hash = '#/weeks?range=3months';
    const { result } = renderHook(() => useRangeChoice());
    act(() => {
      location.hash = '#/plans';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[0]).toEqual({ weeks: { back: 0, kind: 'preset', preset: '3months' } });
  });

  it('keeps each group\'s range apart, and never lets one reset the other', () => {
    location.hash = '#/tokens?range=12months';
    const { result } = renderHook(() => useRangeChoice());
    act(() => {
      location.hash = '#/weeks?range=week&back=2';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[0]).toEqual({
      usage: { back: 0, kind: 'preset', preset: '12months' },
      weeks: { back: 2, kind: 'preset', preset: 'week' },
    });
    // A usage tab with no range in its hash drops the usage pick only.
    act(() => {
      location.hash = '#/costs';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current[0]).toEqual({ weeks: { back: 2, kind: 'preset', preset: 'week' } });
  });

  it('writes a chosen range into the hash of the open tab only', () => {
    location.hash = '#/weeks';
    const { result } = renderHook(() => useRangeChoice());
    act(() => result.current[1]({ back: 0, kind: 'preset', preset: '12months' }));
    expect(location.hash).toBe('#/weeks?range=12months');
    location.hash = '#/plans';
    act(() => result.current[1]({ back: 0, kind: 'preset', preset: 'all' }));
    expect(location.hash).toBe('#/plans');
  });

  it('falls back to no range for an invalid hash', () => {
    location.hash = '#/costs?range=nope';
    const { result } = renderHook(() => useRangeChoice());
    expect(result.current[0]).toEqual({});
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
