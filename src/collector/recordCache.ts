import type { UsageRecord } from '../core/types.ts';
import type { Store } from './store.ts';

interface Loaded {
  mtimeMs: number;
  records: UsageRecord[];
  size: number;
}

/**
 * The stored messages, kept between requests of a long-running server. Each month file's
 * records stay parsed while its size and modification time are the same, so a request
 * reads only the files that changed, appeared or vanished, and none when nothing did.
 * Requests that arrive while a load runs share it.
 */
export class RecordCache {
  private readonly files = new Map<string, Loaded>();
  private merged: readonly UsageRecord[] = [];
  private pending: Promise<readonly UsageRecord[]> | undefined;
  private queued: Promise<readonly UsageRecord[]> | undefined;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  /**
   * Every record, oldest month first; a key in two files counts once, at its first place, as `Store.loadRecords` has it.
   * A request that joins a load already running sees the files as they were when it began; a caller that has just
   * written them (a collector run) passes `fresh` to get a load that begins after its call.
   */
  load(fresh = false): Promise<readonly UsageRecord[]> {
    if (!this.pending)
      return this.start();
    if (!fresh)
      return this.pending;
    this.queued ??= this.pending.catch(() => {}).then(() => {
      this.queued = undefined;
      return this.start();
    });
    return this.queued;
  }

  private start(): Promise<readonly UsageRecord[]> {
    this.pending ??= this.refresh().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async refresh(): Promise<readonly UsageRecord[]> {
    const listed = await this.store.messageFileStats();
    let changed = listed.length !== this.files.size;
    const next = new Map<string, Loaded>();
    await Promise.all(listed.map(async ({ name, mtimeMs, size }) => {
      const known = this.files.get(name);
      if (known && known.size === size && known.mtimeMs === mtimeMs) {
        next.set(name, known);
        return;
      }
      changed = true;
      next.set(name, { mtimeMs, records: await this.store.loadMessageFile(name), size });
    }));
    if (!changed)
      return this.merged;

    this.files.clear();
    const byKey = new Map<string, UsageRecord>();
    for (const { name } of listed) {
      const loaded = next.get(name)!;
      this.files.set(name, loaded);
      for (const record of loaded.records)
        byKey.set(record.key, record);
    }
    this.merged = [...byKey.values()];
    return this.merged;
  }
}

const caches = new Map<string, RecordCache>();

/** The one cache of a data dir's messages for this process. */
export function recordCacheOf(store: Store): RecordCache {
  let cache = caches.get(store.dir);
  if (!cache) {
    cache = new RecordCache(store);
    caches.set(store.dir, cache);
  }
  return cache;
}
