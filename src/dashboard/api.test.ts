import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadRange } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadRange', () => {
  it('sends each value of a filter as a parameter of its kind', async () => {
    const fetch = vi.fn(async (_url: string) => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    await loadRange({ from: 1, to: 2 }, undefined, { filter: { branches: ['b1', 'b2'], models: ['m1', 'm2'], projects: ['p1', 'p2'] } });
    const query = new URL(fetch.mock.calls[0]![0], 'http://localhost').searchParams;
    expect(query.getAll('project')).toEqual(['p1', 'p2']);
    expect(query.getAll('model')).toEqual(['m1', 'm2']);
    expect(query.getAll('branch')).toEqual(['b1', 'b2']);
  });
});
