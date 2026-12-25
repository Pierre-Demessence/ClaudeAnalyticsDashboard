import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { UsageView } from '@/core/usageQueries';
import type { Summary } from '@/dashboard/api';
import type { HistoryTabId } from '@/dashboard/tabs';

import { DAY_MS } from '@/core/calibration';
import { previousRange, resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { rangeContext, useHistoryView, useRangeData } from '@/dashboard/history';
import { HISTORY_TABS } from '@/dashboard/tabs';

const NOW = Date.parse('2026-10-19T12:00:00Z');

function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(NOW - ago).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\secret-app', input: 0, key: ts, model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

const input: SummaryInput = {
  endpointEnabled: false,
  now: NOW,
  planHistory: [],
  records: [rec(DAY_MS), rec(40 * DAY_MS), rec(100 * DAY_MS)],
  snapshots: [],
  timeZone: 'UTC',
  titles: { s1: { title: 'Fix the secret parser' } },
};
const summary: Summary = { ...buildSummary(input), status: {} };

/** Answers `/api/range` like the server, over the stored records. */
function serve() {
  const fetch = vi.fn(async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams;
    const span = (from: string, to: string) => ({ from: Number(params.get(from)), to: Number(params.get(to)) });
    const asked = { previous: params.has('prevFrom') ? span('prevFrom', 'prevTo') : undefined, view: (params.get('view') as null | UsageView) ?? undefined };
    const filter = { branches: params.getAll('branch'), models: params.getAll('model'), projects: params.getAll('project') };
    return Response.json(buildRanged(input, span('from', 'to'), filter, asked));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('useHistoryView', () => {
  beforeEach(() => {
    location.hash = '#/tokens';
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    location.hash = '';
  });

  it('opens a usage tab on Last 4 weeks, and fetches it', async () => {
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    expect(result.current).toMatchObject({ choice: { back: 0, kind: 'preset', preset: '4weeks' }, history: undefined, loading: true, picked: {} });
    await waitFor(() => expect(result.current!.history).toBeDefined());
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('carries the plan fit of the range once it arrives', async () => {
    serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'weeks'));
    await waitFor(() => expect(result.current!.history).toBeDefined());
    const range = result.current!.range!;
    expect(result.current!.history!.planFit).toEqual(buildRanged(input, { from: range.from, to: range.to }).planFit);
  });

  it('opens the usage tabs on Last 4 weeks and Weeks on Last 3 months', () => {
    serve();
    const preset = (tab: HistoryTabId) => renderHook(() => useHistoryView(summary, false, tab)).result.current!.choice;
    const usage = { back: 0, kind: 'preset', preset: '4weeks' };
    expect(Object.fromEntries(HISTORY_TABS.map(tab => [tab, preset(tab)]))).toEqual({
      activity: usage,
      conversations: usage,
      insights: usage,
      models: usage,
      projects: usage,
      tokens: usage,
      tools: usage,
      weeks: { back: 0, kind: 'preset', preset: '3months' },
    });
  });

  it('keeps the usage range out of Weeks while both are picked', () => {
    serve();
    location.hash = '#/tokens?range=12months';
    const { rerender, result } = renderHook(({ tab }) => useHistoryView(summary, false, tab), { initialProps: { tab: 'tokens' as 'tokens' | 'weeks' } });
    expect(result.current!.choice).toEqual({ back: 0, kind: 'preset', preset: '12months' });
    act(() => {
      location.hash = '#/weeks';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    rerender({ tab: 'weeks' });
    expect(result.current!.choice).toEqual({ back: 0, kind: 'preset', preset: '3months' });
    expect(result.current!.picked).toEqual({ usage: { back: 0, kind: 'preset', preset: '12months' } });
  });

  it('is undefined until the summary is there', () => {
    const { result } = renderHook(() => useHistoryView(undefined, false, 'tokens'));
    expect(result.current).toBeUndefined();
  });

  it('fetches the range from the hash, with no data until the answer arrives', async () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    expect(result.current!.loading).toBe(true);
    expect(result.current!.history).toBeUndefined();
    await waitFor(() => expect(result.current!.loading).toBe(false));

    const range = resolveRange({ back: 0, kind: 'preset', preset: '3months' }, rangeContext(summary));
    expect(result.current!.range).toEqual(range);
    expect(result.current!.history!.breakdown).toEqual(buildRanged(input, range).breakdown);
    expect(fetch).toHaveBeenCalledOnce();
    const url = new URL(fetch.mock.calls[0]![0], 'http://localhost');
    expect(url.pathname).toBe('/api/range');
    const previous = previousRange({ back: 0, kind: 'preset', preset: '3months' }, rangeContext(summary))!;
    expect(Object.fromEntries(url.searchParams)).toEqual({ from: String(range.from), prevFrom: String(previous.from), prevTo: String(previous.to), to: String(range.to), tz: expect.any(String), view: 'tokens' });
  });

  it('asks a tab without usage answers for no view and no previous period', async () => {
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'weeks'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect([...new URL(fetch.mock.calls[0]![0], 'http://localhost').searchParams.keys()].sort()).toEqual(['from', 'to', 'tz']);
  });

  it('asks Insights for its own section, against the previous period, under the filters picked', async () => {
    location.hash = '#/insights?project=p1&unit=usd';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'insights'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const params = new URL(fetch.mock.calls[0]![0], 'http://localhost').searchParams;
    expect([...params.keys()].sort()).toEqual(['from', 'prevFrom', 'prevTo', 'project', 'to', 'tz', 'view']);
    expect(params.get('project')).toBe('p1');
    expect(result.current!.history!.insights).toBeDefined();
  });

  it('fetches another view\'s answers, without showing those of the view left, and keeps them for a tab that reads none', async () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { rerender, result } = renderHook(({ tab }) => useHistoryView(summary, false, tab), { initialProps: { tab: 'tokens' as 'activity' | 'tokens' | 'weeks' } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.usage).toHaveProperty('totals');

    rerender({ tab: 'activity' });
    expect(result.current!.history).toBeUndefined();
    expect(result.current!.loading).toBe(true);
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.usage).toHaveProperty('days');
    expect(fetch).toHaveBeenCalledTimes(2);

    rerender({ tab: 'weeks' });
    // The answer held serves a tab that reads no usage while its own is fetched.
    expect(result.current!.history).toBeDefined();
    expect(result.current!.loading).toBe(false);
  });

  it('shows a view\'s last answer at once on coming back to it, while it asks again', async () => {
    location.hash = '#/tokens';
    const fetch = serve();
    const { rerender, result } = renderHook(({ tab }) => useHistoryView(summary, false, tab), { initialProps: { tab: 'tokens' as 'projects' | 'tokens' } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const tokens = result.current!.history!;

    rerender({ tab: 'projects' });
    await waitFor(() => expect(result.current!.history!.usage).not.toHaveProperty('totals'));
    rerender({ tab: 'tokens' });
    expect(result.current!.history).toBe(tokens);
    expect(result.current!.loading).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('asks Models for no model, and keeps the one picked elsewhere without dimming its answer when it changes', async () => {
    location.hash = '#/models?project=p1&model=claude-opus-5-5&unit=usd';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'models'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const params = new URL(fetch.mock.calls[0]![0], 'http://localhost').searchParams;
    expect(params.get('view')).toBe('models');
    expect(params.get('project')).toBe('p1');
    expect(params.has('model')).toBe(false);
    expect(result.current).toMatchObject({ filters: { models: ['claude-opus-5-5'], projects: ['p1'], unit: 'usd' }, modelsPage: true });

    act(() => {
      location.hash = '#/models?project=p1&model=claude-haiku-5-5&unit=usd';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(result.current!.filters!.models).toEqual(['claude-haiku-5-5']);
    expect(result.current!.loading).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
  });

  const asked = (fetch: ReturnType<typeof serve>, call: number) => new URL(fetch.mock.calls[call]![0], 'http://localhost').searchParams;
  const hashChanged = () => act(() => void dispatchEvent(new HashChangeEvent('hashchange')));

  it('shows a view\'s last answer as loading after the range changed on another tab', async () => {
    location.hash = '#/tokens?range=3months';
    serve();
    const { rerender, result } = renderHook(({ tab }) => useHistoryView(summary, false, tab), { initialProps: { tab: 'tokens' as 'projects' | 'tokens' } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const three = result.current!.history!;

    rerender({ tab: 'projects' });
    act(() => result.current!.onChoose({ back: 0, kind: 'preset', preset: 'all' }));
    await hashChanged();
    await waitFor(() => expect(result.current!.loading).toBe(false));
    rerender({ tab: 'tokens' });
    expect(result.current!.history).toBe(three);
    expect(result.current!.loading).toBe(true);
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.breakdown.total.messages).toBe(3);
  });

  it('asks a project\'s page for its project under the range, and never shows another\'s answer', async () => {
    location.hash = '#/projects/a?range=3months';
    const fetch = serve();
    const { rerender, result } = renderHook(({ page }) => useHistoryView(summary, false, 'projects', page), { initialProps: { page: 'a' as string | undefined } });
    expect(result.current).toMatchObject({ choice: { preset: '3months' }, projectPage: true });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect([asked(fetch, 0).get('view'), asked(fetch, 0).get('page'), asked(fetch, 0).has('prevFrom')]).toEqual(['project', 'a', true]);

    rerender({ page: 'b' });
    expect(result.current!.history).toBeUndefined();
    expect(result.current!.loading).toBe(true);
    await waitFor(() => expect(result.current!.history).toBeDefined());

    rerender({ page: undefined });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.projectPage).toBe(false);
    expect([asked(fetch, 2).get('view'), asked(fetch, 2).has('page')]).toEqual(['projects', false]);
  });

  it('asks for no range on a conversation\'s page', () => {
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'conversations', 's1'));
    expect(result.current!.range).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('restores the filters and the unit from the hash, and asks for the filters only', async () => {
    location.hash = '#/activity?project=p1&project=p2&branch=b1&model=m1&unit=usd';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'activity'));
    expect(result.current!.filters).toEqual({ branches: ['b1'], models: ['m1'], projects: ['p1', 'p2'], unit: 'usd' });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(asked(fetch, 0).getAll('project')).toEqual(['p1', 'p2']);
    expect(asked(fetch, 0).getAll('branch')).toEqual(['b1']);
    expect(asked(fetch, 0).getAll('model')).toEqual(['m1']);
    expect(asked(fetch, 0).has('unit')).toBe(false);
  });

  it('keeps the range when the filters change, and the filters when the range does, fetching each', async () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.usage.totals![0]!.calls).toBe(2);

    act(() => result.current!.onFilter!({ models: ['claude-haiku-5-5'] }));
    hashChanged();
    expect(location.hash).toBe('#/tokens?range=3months&model=claude-haiku-5-5');
    expect(result.current!.choice).toEqual({ back: 0, kind: 'preset', preset: '3months' });
    expect(result.current!.loading).toBe(true);
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.usage.totals![0]?.calls ?? 0).toBe(0);

    act(() => result.current!.onChoose({ back: 0, kind: 'preset', preset: 'all' }));
    hashChanged();
    expect(location.hash).toBe('#/tokens?range=all&model=claude-haiku-5-5');
    expect(result.current!.filters).toEqual({ models: ['claude-haiku-5-5'] });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(asked(fetch, 2).getAll('model')).toEqual(['claude-haiku-5-5']);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('fetches nothing for a change of unit alone', async () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    act(() => result.current!.onFilter!({ unit: 'usd' }));
    hashChanged();
    expect(result.current!.filters).toEqual({ unit: 'usd' });
    expect(result.current!.loading).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('keeps the names of the values shown, and hands none out with names hidden', async () => {
    location.hash = '#/tokens?range=3months';
    serve();
    const { rerender, result } = renderHook(({ anonymous }) => useHistoryView(summary, anonymous, 'tokens'), { initialProps: { anonymous: false } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const { name, key } = result.current!.history!.usage.projectOptions![0]!;
    await waitFor(() => expect(result.current!.seen!.get(key!)?.name).toBe(name));

    rerender({ anonymous: true });
    expect(result.current!.seen).toBeUndefined();
    rerender({ anonymous: false });
    expect(result.current!.seen!.get(key!)?.name).toBe(name);
  });

  it('asks a tab without filters for none, keeps them, and does not dim the answer it holds', async () => {
    location.hash = '#/tokens?range=3months&model=claude-opus-5-5';
    const fetch = serve();
    const { rerender, result } = renderHook(({ tab }) => useHistoryView(summary, false, tab), { initialProps: { tab: 'tokens' as 'tokens' | 'weeks' } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    act(() => {
      location.hash = '#/weeks?range=3months';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    rerender({ tab: 'weeks' });
    expect(result.current!.loading).toBe(false);
    expect(result.current!.history).toBeDefined();
    expect(result.current!.filters).toEqual({ models: ['claude-opus-5-5'] });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(asked(fetch, 1).has('model')).toBe(false);
  });

  it('keeps the previous range\'s data, loading, while another is fetched', async () => {
    location.hash = '#/tokens?range=3months';
    serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const three = result.current!.history!;

    act(() => result.current!.onChoose({ back: 0, kind: 'preset', preset: 'all' }));
    act(() => void dispatchEvent(new HashChangeEvent('hashchange')));
    expect(result.current!.loading).toBe(true);
    expect(result.current!.history).toBe(three);
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.history!.breakdown.total.messages).toBe(3);
    expect(three.breakdown.total.messages).toBe(2);
  });

  it('masks names in the ranged data in anonymous mode', async () => {
    location.hash = '#/tokens?range=all';
    serve();
    const { result } = renderHook(() => useHistoryView(summary, true, 'tokens'));
    await waitFor(() => expect(result.current!.loading).toBe(false));
    const json = JSON.stringify(result.current!.history);
    expect(json).not.toContain('secret');
    expect(result.current!.history!.usage.byProject![0]!.name).toBe('Project 1');
  });

  it('reports a failed fetch and stops loading', async () => {
    location.hash = '#/tokens?range=all';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Range too long' }, { status: 400 })));
    const { result } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    await waitFor(() => expect(result.current!.error).toBe('Range too long'));
    expect(result.current!.loading).toBe(false);
    expect(result.current!.history).toBeUndefined();
  });

  it('fetches nothing while the open tab does not read a range, and keeps what was picked', () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { result } = renderHook(() => useHistoryView(summary, false, 'plans'));
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ choice: undefined, history: undefined, picked: { usage: { back: 0, kind: 'preset', preset: '3months' } }, range: undefined });
  });

  it('abandons the request of a range left behind', async () => {
    location.hash = '#/tokens?range=3months';
    const fetch = serve();
    const { unmount } = renderHook(() => useHistoryView(summary, false, 'tokens'));
    const signal = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].signal!;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it('fetches again when the summary reloads and the range includes now, not for a past range', async () => {
    location.hash = '#/tokens?range=4weeks';
    const fetch = serve();
    const { rerender, result } = renderHook(({ shown }) => useHistoryView(shown, false, 'tokens'), { initialProps: { shown: summary } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    rerender({ shown: { ...summary, generatedAt: new Date(NOW + 60_000).toISOString() } });
    // The previous period has moved with now: its answer replaces the one shown without dimming it.
    expect(result.current!.loading).toBe(false);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const previousEnd = (call: number) => new URL(fetch.mock.calls[call]![0], 'http://localhost').searchParams.get('prevTo');
    expect(previousEnd(1)).not.toBe(previousEnd(0));

    act(() => result.current!.onChoose({ back: 1, kind: 'preset', preset: '3months' }));
    act(() => void dispatchEvent(new HashChangeEvent('hashchange')));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    rerender({ shown: { ...summary, generatedAt: new Date(NOW + 120_000).toISOString() } });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('useRangeData', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('fetches nothing without a range', () => {
    const fetch = serve();
    const { result } = renderHook(() => useRangeData(undefined, false));
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current).toEqual({ error: undefined, history: undefined, loading: false });
  });

  it('fetches a range, masks it when anonymous and fetches again for a new reload key', async () => {
    const fetch = serve();
    const range = resolveRange({ back: 0, kind: 'preset', preset: 'all' }, rangeContext(summary));
    const { rerender, result } = renderHook(({ key }) => useRangeData(range, true, key), { initialProps: { key: 'a' } });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(JSON.stringify(result.current.history)).not.toContain('secret');
    rerender({ key: 'b' });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});
