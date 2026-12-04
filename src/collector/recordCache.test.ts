// @vitest-environment node
import type { MockInstance } from 'vitest';

import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '../core/types.ts';

import { RecordCache, recordCacheOf } from './recordCache.ts';
import { Store } from './store.ts';

function rec(key: string, ts: string): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 1, key, model: 'claude-opus-5-5', output: 1, project: 'p', ts };
}

describe('record cache', () => {
  let dir: string;
  let store: Store;
  let reads: MockInstance<Store['loadMessageFile']>;

  const keys = async (cache: RecordCache) => (await cache.load()).map(r => r.key);
  const filesRead = () => reads.mock.calls.map(([name]) => name).sort();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cca-cache-'));
    store = new Store(dir);
    reads = vi.spyOn(store, 'loadMessageFile');
    await store.saveRecords(new Map([['a', rec('a', '2026-09-10T10:00:00Z')], ['b', rec('b', '2026-10-05T10:00:00Z')]]), ['2026-09', '2026-10']);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { force: true, recursive: true });
  });

  it('holds every record, oldest month first', async () => {
    expect(await keys(new RecordCache(store))).toEqual(['a', 'b']);
  });

  it('answers from what it holds when no month file changed, without reading one', async () => {
    const cache = new RecordCache(store);
    const first = await cache.load();
    reads.mockClear();
    expect(await cache.load()).toBe(first);
    expect(reads).not.toHaveBeenCalled();
  });

  it('reads again only the file whose size changed', async () => {
    const cache = new RecordCache(store);
    await cache.load();
    reads.mockClear();
    await store.saveRecords(new Map([['b', rec('b', '2026-10-05T10:00:00Z')], ['c', rec('c', '2026-10-06T10:00:00Z')]]), ['2026-10']);
    expect(await keys(cache)).toEqual(['a', 'b', 'c']);
    expect(filesRead()).toEqual(['messages-2026-10.jsonl']);
  });

  it('reads again a file whose modification time changed with the same size', async () => {
    const cache = new RecordCache(store);
    await cache.load();
    reads.mockClear();
    const later = new Date(Date.now() + 60_000);
    await utimes(join(dir, 'messages-2026-09.jsonl'), later, later);
    await cache.load();
    expect(filesRead()).toEqual(['messages-2026-09.jsonl']);
  });

  it('reads only a file that appeared, and drops one that vanished', async () => {
    const cache = new RecordCache(store);
    await cache.load();
    reads.mockClear();
    await store.saveRecords(new Map([['d', rec('d', '2026-11-01T10:00:00Z')]]), ['2026-11']);
    expect(await keys(cache)).toEqual(['a', 'b', 'd']);
    expect(filesRead()).toEqual(['messages-2026-11.jsonl']);

    reads.mockClear();
    await rm(join(dir, 'messages-2026-09.jsonl'));
    expect(await keys(cache)).toEqual(['b', 'd']);
    expect(reads).not.toHaveBeenCalled();
  });

  it('counts a key in two files once, at its first place with its last value', async () => {
    await store.saveRecords(new Map([['a', { ...rec('a', '2026-10-07T10:00:00Z'), output: 99 }]]), ['2026-10']);
    const loaded = [...(await store.loadRecords()).values()];
    expect(await new RecordCache(store).load()).toEqual(loaded);
  });

  it('loads once for the requests that arrive while it loads', async () => {
    const cache = new RecordCache(store);
    const [one, two, three] = await Promise.all([cache.load(), cache.load(), cache.load()]);
    expect(one).toBe(two);
    expect(two).toBe(three);
    expect(filesRead()).toEqual(['messages-2026-09.jsonl', 'messages-2026-10.jsonl']);
  });

  it('shares a load that is running with a request that arrives meanwhile, and again right after it ends', async () => {
    const cache = new RecordCache(store);
    const first = cache.load();
    await new Promise(resolve => setImmediate(resolve));
    const second = cache.load();
    expect(second).toBe(first);
    await first;
    reads.mockClear();
    await cache.load();
    expect(reads).not.toHaveBeenCalled();
  });

  it('gives a caller that has just written the files a load that begins after its call', async () => {
    const cache = new RecordCache(store);
    const real = store.messageFileStats.bind(store);
    const listing = vi.spyOn(store, 'messageFileStats');
    // The first load lists the files, then waits: it is still running when the files are written and the callers ask.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    listing.mockImplementationOnce(async () => {
      const stats = await real();
      await gate;
      return stats;
    });
    const running = cache.load();
    await new Promise(resolve => setImmediate(resolve));
    await store.saveRecords(new Map([['b', rec('b', '2026-10-05T10:00:00Z')], ['c', rec('c', '2026-10-06T10:00:00Z')]]), ['2026-10']);
    const fresh = [cache.load(true), cache.load(true)];
    release();
    await running;
    const [first, second] = await Promise.all(fresh);
    expect(first!.map(r => r.key)).toEqual(['a', 'b', 'c']);
    expect(second).toBe(first);
    // The running load, then one that began after the call, shared by both fresh callers.
    expect(listing).toHaveBeenCalledTimes(2);
  });

  it('starts a load of its own for a fresh request when none is running', async () => {
    const cache = new RecordCache(store);
    expect((await cache.load(true)).map(r => r.key)).toEqual(['a', 'b']);
  });

  it('lets an error other than a missing file reject the load, and loads again afterwards', async () => {
    const cache = new RecordCache(store);
    vi.spyOn(store, 'messageFileStats').mockRejectedValueOnce(new Error('EPERM'));
    await expect(cache.load()).rejects.toThrow('EPERM');
    expect(await keys(cache)).toEqual(['a', 'b']);
  });

  it('is empty without a data dir', async () => {
    expect(await new RecordCache(new Store(join(dir, 'missing'))).load()).toEqual([]);
  });

  it('tries again after a failed load', async () => {
    const cache = new RecordCache(store);
    reads.mockRejectedValueOnce(new Error('disk'));
    await expect(cache.load()).rejects.toThrow('disk');
    expect(await keys(cache)).toEqual(['a', 'b']);
  });

  it('gives one cache per data dir', () => {
    expect(recordCacheOf(store)).toBe(recordCacheOf(new Store(dir)));
    expect(recordCacheOf(store)).not.toBe(recordCacheOf(new Store(join(dir, 'other'))));
  });
});
