import { act, renderHook } from '@testing-library/react';
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultChoice, FILTER_TABS, filtersFromHash, hasFilters, hasRange, HISTORY_TABS, pageFromHash, rangeFromHash, rangeGroupOf, TAB_GROUPS, tabFromHash, tabHref, TABS, useFilterChoice, usePageKey, useRangeChoice, useView, viewFromHash, yearFromHash, yearHref } from '@/dashboard/tabs';

describe('tabs', () => {
  it('lists the fourteen tabs in the menu\'s order, in its two groups', () => {
    expect(TABS.map(t => t.id)).toEqual(['overview', 'weeks', 'sessions', 'plans', 'calibration', 'tokens', 'activity', 'projects', 'models', 'conversations', 'tools', 'insights', 'year', 'achievements']);
    expect(TAB_GROUPS.map(g => [g.label, TABS.filter(t => t.group === g.id).map(t => t.label)])).toEqual([
      ['Limits', ['Overview', 'Weeks', '5-hour sessions', 'Plans', 'Calibration']],
      ['Usage', ['Tokens', 'Activity', 'Projects', 'Models', 'Conversations', 'Tools', 'Insights', 'Year in review', 'Achievements']],
    ]);
  });

  it('reads a range on Weeks and the seven usage tabs only, not on 5-hour sessions', () => {
    expect(HISTORY_TABS).toEqual(['weeks', 'tokens', 'activity', 'projects', 'models', 'conversations', 'tools', 'insights']);
    expect(TABS.filter(t => hasRange(t.id)).map(t => t.id)).toEqual([...HISTORY_TABS]);
  });

  it('groups the usage tabs and gives Weeks its own range', () => {
    expect(HISTORY_TABS.map(id => rangeGroupOf(id))).toEqual(['weeks', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage', 'usage']);
    expect(rangeGroupOf('overview')).toBeUndefined();
    expect(rangeGroupOf('sessions')).toBeUndefined();
    expect(rangeGroupOf('plans')).toBeUndefined();
  });

  it('opens the usage tabs on Last 4 weeks and Weeks on Last 3 months', () => {
    const usage = { back: 0, kind: 'preset', preset: '4weeks' };
    expect(HISTORY_TABS.map(id => defaultChoice(id))).toEqual([
      { back: 0, kind: 'preset', preset: '3months' },
      ...Array.from({ length: 7 }).fill(usage),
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
    expect(tabFromHash('#/tokens')).toBe('tokens');
    expect(tabFromHash('#/projects')).toBe('projects');
    expect(tabFromHash('#/conversations')).toBe('conversations');
    expect(tabFromHash('#/tools')).toBe('tools');
    expect(tabFromHash('#/insights')).toBe('insights');
    expect(tabFromHash('#/weeks')).toBe('weeks');
    expect(tabFromHash('#/plans')).toBe('plans');
    expect(tabFromHash('#/sessions')).toBe('sessions');
    expect(tabFromHash('#calibration')).toBe('calibration');
  });

  it('opens Tokens for the old Costs link, with or without a range', () => {
    expect(tabFromHash('#/costs')).toBe('tokens');
    expect(tabFromHash('#/costs?range=3months')).toBe('tokens');
    expect(tabFromHash('#/costs?from=2026-09-01&to=2026-09-30')).toBe('tokens');
  });

  it('falls back to overview for an unknown tab, the former ones included', () => {
    expect(tabFromHash('#/nope')).toBe('overview');
    expect(tabFromHash('#/usage')).toBe('overview');
    expect(tabFromHash('#/breakdown?range=week')).toBe('overview');
  });

  it('opens the achievements at their hash, without a range or filters', () => {
    expect(tabFromHash('#/achievements')).toBe('achievements');
    expect(hasRange('achievements')).toBe(false);
    expect(tabHref('achievements', {}, { models: ['m'], unit: 'usd' })).toBe('#/achievements');
  });

  it('reads the year of the year in review, and no other range', () => {
    expect(tabFromHash('#/year?year=2025')).toBe('year');
    expect(hasRange('year')).toBe(false);
    expect([yearFromHash('#/year?year=2025'), yearFromHash(yearHref(2024))]).toEqual([2025, 2024]);
    for (const hash of ['#/year', '#/year?year=25', '#/year?year=abcd', '#/year?year=20250', '#/year?year='])
      expect(yearFromHash(hash), hash).toBeUndefined();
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
    expect(tabHref('tokens', picked)).toBe('#/tokens?range=4weeks&back=1');
    expect(tabHref('insights', picked)).toBe('#/insights?range=4weeks&back=1');
    expect(tabHref('weeks', picked)).toBe('#/weeks?from=2026-09-01&to=2026-09-30');
  });

  it('never carries one group\'s range to the other\'s tabs', () => {
    expect(tabHref('weeks', { usage })).toBe('#/weeks');
    expect(tabHref('tokens', { weeks })).toBe('#/tokens');
  });

  it('leaves the other tabs and a missing range alone', () => {
    expect(tabHref('overview', { usage, weeks })).toBe('#/overview');
    expect(tabHref('calibration', { usage, weeks })).toBe('#/calibration');
    expect(tabHref('tokens')).toBe('#/tokens');
    expect(tabHref('tokens', {})).toBe('#/tokens');
  });
});

describe('filters in the hash', () => {
  const filters = { branches: ['b1'], models: ['claude-opus-5-5', 'claude-haiku-5-5'], projects: ['p1', 'p2'], unit: 'usd' } as const;
  const query = 'project=p1&project=p2&branch=b1&model=claude-opus-5-5&model=claude-haiku-5-5&unit=usd';

  it('are carried by the links to Tokens, Activity, Projects, Models, Conversations, Tools and Insights only, after the range', () => {
    const picked = { usage: { back: 0, kind: 'preset', preset: 'week' } } as const;
    expect(TABS.filter(t => hasFilters(t.id)).map(t => t.id)).toEqual([...FILTER_TABS]);
    expect(FILTER_TABS).toEqual(['tokens', 'activity', 'projects', 'models', 'conversations', 'tools', 'insights']);
    expect(tabHref('tokens', picked, filters)).toBe(`#/tokens?range=week&${query}`);
    expect(tabHref('activity', undefined, filters)).toBe(`#/activity?${query}`);
    expect(tabHref('projects', picked, filters)).toBe(`#/projects?range=week&${query}`);
    expect(tabHref('conversations', {}, filters)).toBe(`#/conversations?${query}`);
    expect(tabHref('insights', picked, filters)).toBe(`#/insights?range=week&${query}`);
    expect(tabHref('tools', picked, filters)).toBe(`#/tools?range=week&${query}`);
    expect(tabHref('weeks', {}, filters)).toBe('#/weeks');
    expect(tabHref('overview', picked, filters)).toBe('#/overview');
    expect(tabHref('browse', picked, filters)).toBe('#/browse');
    expect(tabHref('tokens', {}, {})).toBe('#/tokens');
    expect(tabHref('tokens', {}, { models: [] })).toBe('#/tokens');
  });

  it('are read back from the hash, whatever characters they hold', () => {
    expect(filtersFromHash(`#/tokens?range=week&${query}`)).toEqual(filters);
    const odd = { models: ['a b&c=d?e#f'] };
    expect(filtersFromHash(tabHref('tokens', {}, odd))).toEqual(odd);
    expect(filtersFromHash('#/tokens?range=week')).toEqual({});
  });

  it('leave out what the server would refuse, repeats and an unknown unit', () => {
    expect(filtersFromHash(`#/tokens?model=&model=${'x'.repeat(201)}&model=${'y'.repeat(200)}&project=p1&project=p1&unit=eur`))
      .toEqual({ models: ['y'.repeat(200)], projects: ['p1'] });
    const many = Array.from({ length: 101 }, (_, i) => `branch=b${i}`).join('&');
    expect(filtersFromHash(`#/tokens?${many}`).branches).toHaveLength(100);
  });
});

describe('a page within a tab', () => {
  const usage = { back: 0, kind: 'preset', preset: 'week' } as const;

  afterEach(() => {
    location.hash = '';
  });

  it('has its key in the path, before the same query as its list', () => {
    expect(tabHref('conversations', { usage }, { projects: ['k1'], unit: 'usd' }, 'abc-1')).toBe('#/conversations/abc-1?range=week&project=k1&unit=usd');
    expect(tabHref('conversations', {}, {}, 'a/b?c#d')).toBe('#/conversations/a%2Fb%3Fc%23d');
  });

  it('is read back from the hash, on the tabs that have pages', () => {
    for (const key of ['abc-1', 'a/b?c#d'])
      expect(pageFromHash(tabHref('conversations', { usage }, {}, key))).toBe(key);
    for (const hash of ['#/conversations', '#/conversations/', '#/conversations?range=week', '#/tokens/abc', '#/nope/abc'])
      expect(pageFromHash(hash), hash).toBeUndefined();
    // A project's page is read the same way.
    expect(pageFromHash(tabHref('projects', { usage }, {}, 'k1'))).toBe('k1');
    expect(viewFromHash('#/projects/k1?range=week', true)).toBe('projects');
    // A hand-broken address still opens a page, which says there is no such conversation.
    expect(pageFromHash('#/conversations/%E0%A4%A')).toBe('%E0%A4%A');
  });

  it('opens its tab, on both shells, its range and filters read as the list\'s', () => {
    const hash = '#/conversations/abc?range=week&project=k1';
    for (const phone of [true, false])
      expect(viewFromHash(hash, phone)).toBe('conversations');
    expect(rangeFromHash(hash)).toEqual(usage);
    expect(filtersFromHash(hash)).toEqual({ projects: ['k1'] });
  });

  it('stays open when the unit is picked', () => {
    location.hash = '#/conversations/abc?range=week';
    const { result } = renderHook(() => ({ filters: useFilterChoice(), key: usePageKey() }));
    expect(result.current.key).toBe('abc');
    act(() => result.current.filters[1]({ unit: 'usd' }));
    expect(location.hash).toBe('#/conversations/abc?range=week&unit=usd');
  });

  it('is never read beside another tab while the address changes', () => {
    location.hash = '#/projects/p';
    const read = new Set<string>();
    renderHook(() => {
      const view = useView(false);
      // A browser renders between two listeners of one navigation: this one, added between the hooks, does the same.
      useEffect(() => {
        // eslint-disable-next-line react-dom/no-flush-sync -- forces the render a browser makes on its own
        const render = () => flushSync(() => {});
        window.addEventListener('hashchange', render);
        return () => window.removeEventListener('hashchange', render);
      }, []);
      const key = usePageKey();
      read.add(`${view} ${key}`);
    });
    act(() => {
      location.hash = '#/conversations';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect([...read]).toEqual(['projects p', 'conversations undefined']);
  });

  it('is left by the link to its tab', () => {
    location.hash = '#/conversations/abc';
    const { result } = renderHook(() => usePageKey());
    act(() => {
      location.hash = tabHref('conversations');
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current).toBeUndefined();
  });
});

describe('useFilterChoice', () => {
  const change = (hash: string) => act(() => {
    location.hash = hash;
    dispatchEvent(new HashChangeEvent('hashchange'));
  });
  const fire = () => act(() => void dispatchEvent(new HashChangeEvent('hashchange')));

  afterEach(() => {
    location.hash = '';
  });

  it('restores the filters and the unit from the hash, and again on the way back to it', () => {
    location.hash = '#/tokens?model=m1&unit=usd';
    const { result } = renderHook(() => useFilterChoice());
    expect(result.current[0]).toEqual({ models: ['m1'], unit: 'usd' });
    change('#/tokens?model=m2');
    expect(result.current[0]).toEqual({ models: ['m2'] });
    change('#/tokens?model=m1&unit=usd');
    expect(result.current[0]).toEqual({ models: ['m1'], unit: 'usd' });
  });

  it('keeps them while a tab without filters is open, and drops them on a filter tab that names none', () => {
    location.hash = '#/activity?project=p1';
    const { result } = renderHook(() => useFilterChoice());
    for (const hash of ['#/weeks?range=week', '#/weeks', '#/overview', '#/browse', '#/summary']) {
      change(hash);
      expect(result.current[0], hash).toEqual({ projects: ['p1'] });
    }
    change('#/tokens?range=week');
    expect(result.current[0]).toEqual({});
  });

  it('writes them into the open tab\'s hash and keeps the range', () => {
    location.hash = '#/activity?range=3months';
    const { result } = renderHook(() => useFilterChoice());
    act(() => result.current[1]({ projects: ['p1'], unit: 'usd' }));
    expect(location.hash).toBe('#/activity?range=3months&project=p1&unit=usd');
    fire();
    expect(result.current[0]).toEqual({ projects: ['p1'], unit: 'usd' });
    act(() => result.current[1]({}));
    expect(location.hash).toBe('#/activity?range=3months');
    fire();
    expect(result.current[0]).toEqual({});
  });

  it('names no range while the hash has none', () => {
    location.hash = '#/tokens';
    const { result } = renderHook(() => useFilterChoice());
    act(() => result.current[1]({ unit: 'usd' }));
    expect(location.hash).toBe('#/tokens?unit=usd');
  });

  it('writes none into a tab without filters', () => {
    const { result } = renderHook(() => useFilterChoice());
    for (const hash of ['#/plans', '#/weeks?range=week']) {
      location.hash = hash;
      act(() => result.current[1]({ unit: 'usd' }));
      expect(location.hash).toBe(hash);
    }
  });

  it('are kept by a chosen range', () => {
    location.hash = '#/tokens?range=week&branch=b1&unit=usd';
    const { result } = renderHook(() => useRangeChoice());
    act(() => result.current[1]({ back: 0, kind: 'preset', preset: 'all' }));
    expect(location.hash).toBe('#/tokens?range=all&branch=b1&unit=usd');
    act(() => result.current[1]({ from: '2026-09-01', kind: 'custom', to: '2026-09-30' }));
    expect(location.hash).toBe('#/tokens?from=2026-09-01&to=2026-09-30&branch=b1&unit=usd');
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

describe('useView', () => {
  afterEach(() => {
    location.hash = '';
  });

  it('follows hash changes', () => {
    location.hash = '#/costs';
    const { result } = renderHook(() => useView(false));
    expect(result.current).toBe('tokens');
    act(() => {
      location.hash = '#/calibration';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current).toBe('calibration');
  });
});

describe('viewFromHash', () => {
  it('opens the landing with no view in the hash: Summary on a phone, Overview on a desktop', () => {
    for (const hash of ['', '#', '#/', '#/nope', '#/usage', '#/breakdown?range=week']) {
      expect(viewFromHash(hash, true), hash).toBe('summary');
      expect(viewFromHash(hash, false), hash).toBe('overview');
    }
  });

  it('opens Overview itself on both, by its id', () => {
    expect(viewFromHash('#/overview', true)).toBe('overview');
    expect(viewFromHash('#/overview', false)).toBe('overview');
  });

  it('opens Tokens for the old Costs link on both, with or without a range', () => {
    expect(viewFromHash('#/costs', true)).toBe('tokens');
    expect(viewFromHash('#/costs?range=3months', false)).toBe('tokens');
  });

  it('opens Summary and Browse on a phone only; a desktop hash for them opens the landing', () => {
    expect(viewFromHash('#/summary', true)).toBe('summary');
    expect(viewFromHash('#/summary?range=week', true)).toBe('summary');
    expect(viewFromHash('#/summary', false)).toBe('overview');
    expect(viewFromHash('#/browse', true)).toBe('browse');
    expect(viewFromHash('#/browse', false)).toBe('overview');
  });

  it('reads a tab the same on both', () => {
    expect(viewFromHash('#/tokens', true)).toBe('tokens');
    expect(viewFromHash('#/costs', false)).toBe('tokens');
    expect(viewFromHash('#/nope', true)).toBe('summary');
  });

  it('gives Summary and Browse no range and a plain link', () => {
    expect(hasRange('summary')).toBe(false);
    expect(hasRange('browse')).toBe(false);
    expect(tabHref('summary', { usage: { back: 0, kind: 'preset', preset: 'week' } })).toBe('#/summary');
    expect(tabHref('browse', { usage: { back: 0, kind: 'preset', preset: 'week' } })).toBe('#/browse');
  });
});
