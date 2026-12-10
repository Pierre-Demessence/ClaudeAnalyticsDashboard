import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Summary } from '@/dashboard/api';

import { useUpdate } from '@/dashboard/useUpdate';

const NPM = { install: 'npm', latest: '0.7.0', version: '0.6.2' };

/** Only the two fields the hook reads. */
const summary = (updateCheck: boolean, generatedAt = 'a') => ({ generatedAt, updateCheck }) as unknown as Summary;

describe('useUpdate', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('drops the offer at once when a save turns the check off, before the next answer', async () => {
    const fetch = vi.fn(async () => Response.json(NPM));
    vi.stubGlobal('fetch', fetch);
    const { rerender, result } = renderHook(({ s }) => useUpdate(s), { initialProps: { s: summary(true) } });
    await waitFor(() => expect(result.current.view.latest).toBe('0.7.0'));
    expect(result.current.view.noticeShown).toBe(true);
    rerender({ s: summary(false) });
    expect(result.current.view.latest).toBeUndefined();
    expect(result.current.view.noticeShown).toBe(false);
    expect(result.current.view.version).toBe('0.6.2');
  });

  it('offers a check only where the install checks and the setting is on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ install: 'other', version: '0.6.2' })));
    const other = renderHook(() => useUpdate(summary(true)));
    await waitFor(() => expect(other.result.current.install).toBe('other'));
    expect(other.result.current.view.canCheck).toBe(false);

    vi.stubGlobal('fetch', vi.fn(async () => Response.json(NPM)));
    const { rerender, result } = renderHook(({ s }) => useUpdate(s), { initialProps: { s: summary(true) } });
    await waitFor(() => expect(result.current.view.canCheck).toBe(true));
    rerender({ s: summary(false) });
    expect(result.current.view.canCheck).toBe(false);
  });

  it('takes the answer of a check in, and rejects when npm did not answer', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ install: 'npm', version: '0.6.2' }))
      .mockResolvedValueOnce(Response.json(NPM))
      .mockResolvedValueOnce(Response.json({ error: 'npm did not answer' }, { status: 502 }));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useUpdate(summary(true)));
    await waitFor(() => expect(result.current.install).toBe('npm'));
    expect(result.current.view.latest).toBeUndefined();

    await act(async () => {
      await result.current.view.onCheck!();
    });
    expect(result.current.view.latest).toBe('0.7.0');
    const [url, init] = fetch.mock.calls[1] as [string, RequestInit];
    expect(url).toContain('/api/update-check');
    expect(init.method).toBe('POST');

    await expect(result.current.view.onCheck!()).rejects.toThrow('npm did not answer');
    expect(result.current.view.latest).toBe('0.7.0');
  });

  it('keeps the last answer when a later read fails, so an open dialog stays', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(NPM))
      .mockRejectedValue(new Error('restarting'));
    vi.stubGlobal('fetch', fetch);
    const { rerender, result } = renderHook(({ s }) => useUpdate(s), { initialProps: { s: summary(true) } });
    await waitFor(() => expect(result.current.install).toBe('npm'));
    act(() => result.current.view.onOpenDialog());
    rerender({ s: summary(true, 'b') });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(result.current.install).toBe('npm');
    expect(result.current.view.latest).toBe('0.7.0');
    expect(result.current.dialogOpen).toBe(true);
  });
});
