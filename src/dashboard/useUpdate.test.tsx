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
