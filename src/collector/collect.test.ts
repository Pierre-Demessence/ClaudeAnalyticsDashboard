// @vitest-environment node
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collect } from './collect.ts';
import { acquireLock } from './lock.ts';
import { recordCacheOf } from './recordCache.ts';
import { SCAN_FORMAT, Store } from './store.ts';

const NOW = Date.parse('2026-10-02T09:00:00Z');

/** Freezes a record and everything nested in it: a write to it then throws. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function assistantLine(id: string, output: number, version = '2.1.287') {
  return JSON.stringify({
    message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: output } },
    requestId: `req_${id}`,
    sessionId: 's1',
    timestamp: '2026-10-02T08:00:00Z',
    type: 'assistant',
    version,
  });
}

const HIT_LINE = JSON.stringify({
  error: 'rate_limit',
  isApiErrorMessage: true,
  message: { content: [{ text: 'You have hit your session limit', type: 'text' }], model: '<synthetic>' },
  quotaLimits: { rateLimitType: 'five_hour', resetsAt: 1790999400 },
  sessionId: 's2',
  timestamp: '2026-10-02T08:30:00Z',
  type: 'assistant',
  uuid: 'hit-1',
});

const USAGE = {
  five_hour: { resets_at: '2026-10-02T12:50:00Z', utilization: 35 },
  seven_day: { resets_at: '2026-10-07T20:00:00Z', utilization: 44 },
};

describe('collect', () => {
  let root: string;
  let claudeDir: string;
  let dataDir: string;
  const fetchImpl = vi.fn(async () => Response.json(USAGE));

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cca-collect-'));
    claudeDir = join(root, 'claude');
    dataDir = join(root, 'data');
    await mkdir(join(claudeDir, 'projects', 'proj-a', 'session', 'subagents'), { recursive: true });
    await writeFile(join(claudeDir, '.credentials.json'), JSON.stringify({
      claudeAiOauth: { accessToken: 'secret-token', expiresAt: NOW + 3_600_000, rateLimitTier: 'tier', subscriptionType: 'pro' },
    }));
    await writeFile(join(claudeDir, 'projects', 'proj-a', 's1.jsonl'), [
      assistantLine('m1', 3),
      assistantLine('m1', 600),
      JSON.stringify({ type: 'user' }),
      '{broken',
      '',
    ].join('\n'));
    await writeFile(join(claudeDir, 'projects', 'proj-a', 'session', 'subagents', 'agent.jsonl'), assistantLine('m2', 10, '2.1.300'));
    // The endpoint is opt-in; most tests here exercise it.
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'settings.json'), JSON.stringify({ endpointEnabled: true }));
    fetchImpl.mockClear();
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it('records when the subscription started, and keeps it when the file is out of sight', async () => {
    await writeFile(join(root, '.claude.json'), JSON.stringify({ oauthAccount: { billingType: 'stripe_subscription', emailAddress: 'someone@example.com', subscriptionCreatedAt: '2026-09-28T19:26:39Z' } }));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect((await new Store(dataDir).loadStatus()).subscriptionStartedAt).toBe('2026-09-28T19:26:39.000Z');
    await rm(join(root, '.claude.json'));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 1000 });
    expect((await new Store(dataDir).loadStatus()).subscriptionStartedAt).toBe('2026-09-28T19:26:39.000Z');
    expect(JSON.stringify(await new Store(dataDir).loadStatus())).not.toContain('someone@example.com');
  });

  it('imports deduplicated messages, including subagents, and takes a snapshot', async () => {
    const result = await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect(result.skipped).toBeUndefined();

    const store = new Store(dataDir);
    const records = await store.loadRecords();
    expect(records.size).toBe(2);
    expect(records.get('m1|req_m1')?.output).toBe(600);
    expect(records.get('m2|req_m2')?.project).toBe('proj-a');

    expect(await store.loadSnapshots()).toEqual([expect.objectContaining({ subscriptionType: 'pro', weekly: 44 })]);
    expect((await store.loadSettings()).planHistory).toEqual([{ from: '2026-10-02T09:00:00.000Z', plan: 'pro', source: 'detected' }]);
    const status = await store.loadStatus();
    expect(status).toMatchObject({ claudeCodeVersion: '2.1.300', endpointResult: 'ok', malformedLines: 1, messages: 2 });
  });

  it('takes a subagent\'s type from the metadata file beside its transcript, never its description', async () => {
    const dir = join(claudeDir, 'projects', 'proj-a', 'session', 'subagents');
    await writeFile(join(dir, 'agent.jsonl'), JSON.stringify({ ...JSON.parse(assistantLine('m2', 10)), isSidechain: true }));
    await writeFile(join(dir, 'agent.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'secret task' }));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

    const store = new Store(dataDir);
    expect((await store.loadRecords()).get('m2|req_m2')?.agentType).toBe('Explore');
    expect(await readFile(join(dataDir, 'messages-2026-10.jsonl'), 'utf8')).not.toContain('secret task');
  });

  it('takes the type of a subagent run by a workflow from the metadata file beside its transcript', async () => {
    const dir = join(claudeDir, 'projects', 'proj-a', 'session', 'subagents', 'workflows', 'wf_1');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'agent.jsonl'), JSON.stringify({ ...JSON.parse(assistantLine('m2', 10)), isSidechain: true }));
    await writeFile(join(dir, 'agent.meta.json'), JSON.stringify({ agentType: 'reviewer', description: 'secret task' }));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

    const store = new Store(dataDir);
    expect((await store.loadRecords()).get('m2|req_m2')?.agentType).toBe('reviewer');
    expect(await readFile(join(dataDir, 'messages-2026-10.jsonl'), 'utf8')).not.toContain('secret task');
  });

  it('stores rate-limit hits as events, once, without their text', async () => {
    await writeFile(join(claudeDir, 'projects', 'proj-a', 's2.jsonl'), `${HIT_LINE}\n`);
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });

    const store = new Store(dataDir);
    expect([...(await store.loadEvents()).values()]).toEqual([
      { key: 'hit-1', kind: 'limit', limitType: 'five_hour', resetsAt: '2026-10-03T03:50:00.000Z', sessionId: 's2', ts: '2026-10-02T08:30:00Z' },
    ]);
    expect(await readFile(join(dataDir, 'events.jsonl'), 'utf8')).not.toContain('hit your');
  });

  it('never writes the token to the data dir', async () => {
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    for (const name of ['messages-2026-10.jsonl', 'snapshots.jsonl', 'settings.json', 'status.json', 'scan-state.json'])
      expect(await readFile(join(dataDir, name), 'utf8')).not.toContain('secret-token');
  });

  it('respects the throttle unless forced', async () => {
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 5 * 60_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await collect({ claudeDir, dataDir, fetchImpl, force: true, now: NOW + 6 * 60_000 });
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 30 * 60_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not spend the throttle on an expired token, so the refreshed one is used at once', async () => {
    const credentialsPath = join(claudeDir, '.credentials.json');
    await writeFile(credentialsPath, JSON.stringify({ claudeAiOauth: { accessToken: 'old', expiresAt: NOW - 1000 } }));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await new Store(dataDir).loadStatus()).endpointResult).toBe('expired');

    await writeFile(credentialsPath, JSON.stringify({ claudeAiOauth: { accessToken: 'new', expiresAt: NOW + 3_600_000 } }));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await new Store(dataDir).loadStatus()).endpointResult).toBe('ok');
  });

  it('records endpoint failures without failing the run', async () => {
    const failing = vi.fn(async () => new Response('', { status: 429 }));
    const result = await collect({ claudeDir, dataDir, fetchImpl: failing, now: NOW });
    expect(result.skipped).toBeUndefined();
    expect((await new Store(dataDir).loadStatus()).endpointResult).toBe('http-429');
    expect((await new Store(dataDir).loadRecords()).size).toBe(2);
  });

  it('keeps imported messages after Claude Code deletes a transcript', async () => {
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    await rm(join(claudeDir, 'projects', 'proj-a', 's1.jsonl'));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });
    expect((await new Store(dataDir).loadRecords()).size).toBe(2);
  });

  it('records an unexpected failure in the status and rethrows', async () => {
    // A directory where a month file should be makes loading fail.
    await mkdir(join(dataDir, 'messages-2026-10.jsonl'), { recursive: true });
    await expect(collect({ claudeDir, dataDir, fetchImpl, now: NOW })).rejects.toThrow();
    const status = await new Store(dataDir).loadStatus();
    expect(status.lastError).toBeTruthy();
    expect(status.lastRunAt).toBe(new Date(NOW).toISOString());
  });

  it('imports the messages again at the next run when a run fails to write them', async () => {
    const crash = vi.spyOn(Store.prototype, 'saveRecords').mockRejectedValueOnce(new Error('EPERM'));
    try {
      await expect(collect({ claudeDir, dataDir, fetchImpl, now: NOW })).rejects.toThrow('EPERM');
    }
    finally {
      crash.mockRestore();
    }
    expect(await new Store(dataDir).loadRecords()).toHaveProperty('size', 0);
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });
    expect(await new Store(dataDir).loadRecords()).toHaveProperty('size', 2);
  });

  it('releases the lock and resets the status when status.json is corrupt', async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'status.json'), '{corrupt');
    await expect(collect({ claudeDir, dataDir, fetchImpl, now: NOW })).rejects.toThrow();
    expect((await new Store(dataDir).loadStatus()).lastError).toBeTruthy();
    expect(await collect({ claudeDir, dataDir, fetchImpl, now: NOW })).not.toEqual({ skipped: 'locked' });
  });

  it('skips the endpoint when it is disabled', async () => {
    const store = new Store(dataDir);
    await store.ensureDir();
    await store.saveSettings({ endpointEnabled: false, limitThreshold: 95, planHistory: [], throttleMinutes: 15, updateCheck: true, weekLimitThreshold: 98 });
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('leaves the credentials alone until the endpoint is turned on', async () => {
    await rm(join(dataDir, 'settings.json'));
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await new Store(dataDir).loadStatus()).endpointResult).toBeUndefined();
    expect((await new Store(dataDir).loadSettings()).endpointEnabled).toBe(false);
  });

  it('exits without writing while another run holds the lock', async () => {
    await mkdir(dataDir, { recursive: true });
    const release = await acquireLock(dataDir, NOW);
    expect(await collect({ claudeDir, dataDir, fetchImpl, now: NOW })).toEqual({ skipped: 'locked' });
    await release!();
    expect(await new Store(dataDir).loadRecords()).toHaveProperty('size', 0);
  });

  it('dates a run that waited for the lock from when it ran, not from when it began waiting', async () => {
    await mkdir(dataDir, { recursive: true });
    const release = await acquireLock(dataDir, NOW);
    const started = Date.now();
    setTimeout(() => void release!(), 200);
    const result = await collect({ claudeDir, dataDir, fetchImpl, lockWait: { timeoutMs: 2_000 }, now: NOW });
    const waited = Date.now() - started;
    expect(result.skipped).toBeUndefined();
    const ranAt = Date.parse((await new Store(dataDir).loadStatus()).lastRunAt!);
    expect(ranAt).toBeGreaterThanOrEqual(NOW + 150);
    expect(ranAt).toBeLessThanOrEqual(NOW + waited);
  });

  it('keeps the conversation titles in sessions.json', async () => {
    await writeFile(join(claudeDir, 'projects', 'proj-a', 's2.jsonl'), `${JSON.stringify({ aiTitle: 'Plan the parser', sessionId: 's2', type: 'ai-title' })}\n`);
    await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
    expect(await new Store(dataDir).loadSessions()).toEqual({ s2: { source: 'ai', title: 'Plan the parser' } });
  });

  it('reads a scan state from before formats existed', async () => {
    const files = { 'proj-a/s1.jsonl': { malformed: 2, mtimeMs: 0, offset: 5 } };
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'scan-state.json'), JSON.stringify(files));
    expect(await new Store(dataDir).loadScanState()).toEqual({ files, format: 1 });
  });

  it('drops the per-file keys a format-1 collector adds to a newer scan state', async () => {
    const files = { 'proj-a/s1.jsonl': { mtimeMs: 0, offset: 5 } };
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'scan-state.json'), JSON.stringify({ files, format: 2, [join('proj-a', 's2.jsonl')]: { mtimeMs: 0, offset: 9 } }));
    expect(await new Store(dataDir).loadScanState()).toEqual({ files, format: 2 });
  });

  it('reads the keys a Windows collector wrote with backslashes, keeping the entry read further', async () => {
    const files = {
      'proj-a/s1.jsonl': { mtimeMs: 2, offset: 9 },
      'proj-a/s2.jsonl': { mtimeMs: 1, offset: 4 },
      'proj-a\\s1.jsonl': { mtimeMs: 1, offset: 5 },
      'proj-a\\s2.jsonl': { mtimeMs: 2, offset: 8 },
      'proj-a\\s3\\subagents\\agent.jsonl': { mtimeMs: 1, offset: 3 },
      // An entry from before offsets existed, met first.
      'proj-a/s4.jsonl': { mtimeMs: 1 },
      'proj-a\\s4.jsonl': { mtimeMs: 2, offset: 0 },
    };
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'scan-state.json'), JSON.stringify({ files, format: SCAN_FORMAT }));
    expect(await new Store(dataDir).loadScanState()).toEqual({
      format: SCAN_FORMAT,
      files: {
        'proj-a/s1.jsonl': { mtimeMs: 2, offset: 9 },
        'proj-a/s2.jsonl': { mtimeMs: 2, offset: 8 },
        'proj-a/s3/subagents/agent.jsonl': { mtimeMs: 1, offset: 3 },
        'proj-a/s4.jsonl': { mtimeMs: 2, offset: 0 },
      },
    });
  });

  it('skips its run when a newer collector wrote the data dir, saying so in the status', async () => {
    const store = new Store(dataDir);
    await store.saveScanState({ files: {}, format: SCAN_FORMAT + 1 });
    await expect(collect({ claudeDir, dataDir, fetchImpl, now: NOW })).rejects.toThrow(/newer version/);
    expect(await store.loadScanState()).toEqual({ files: {}, format: SCAN_FORMAT + 1 });
    expect((await store.loadRecords()).size).toBe(0);
    expect((await store.loadStatus()).lastError).toMatch(/newer version/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe('between full scans', () => {
    const s1 = () => join(claudeDir, 'projects', 'proj-a', 's1.jsonl');

    /** `s1.jsonl` is marked as last scanned long ago, then grows by a message. */
    async function growAnOldTranscript() {
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
      const store = new Store(dataDir);
      const scanState = await store.loadScanState();
      scanState.files['proj-a/s1.jsonl']!.mtimeMs = 0;
      await store.saveScanState(scanState);
      await appendFile(s1(), `${assistantLine('m3', 5)}\n`);
      return store;
    }

    it('leaves a transcript that was not recent for the next full scan', async () => {
      const store = await growAnOldTranscript();
      await collect({ claudeDir, dataDir, fetchImpl, fullScan: false, now: NOW + 60_000 });
      expect((await store.loadRecords()).has('m3|req_m3')).toBe(false);
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 120_000 });
      expect((await store.loadRecords()).has('m3|req_m3')).toBe(true);
    });

    it('imports a new transcript at once', async () => {
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
      await writeFile(join(claudeDir, 'projects', 'proj-a', 's3.jsonl'), assistantLine('m4', 7));
      await collect({ claudeDir, dataDir, fetchImpl, fullScan: false, now: NOW + 60_000 });
      expect((await new Store(dataDir).loadRecords()).has('m4|req_m4')).toBe(true);
    });

    it('reads every transcript after a scan format bump, whatever the schedule says', async () => {
      const store = await growAnOldTranscript();
      await store.saveScanState({ ...await store.loadScanState(), format: SCAN_FORMAT - 1 });
      await collect({ claudeDir, dataDir, fetchImpl, fullScan: false, now: NOW + 60_000 });
      expect((await store.loadRecords()).has('m3|req_m3')).toBe(true);
    });
  });

  describe('starting from a record cache', () => {
    const s1 = () => join(claudeDir, 'projects', 'proj-a', 's1.jsonl');
    const answered = (id: string) => JSON.stringify({ message: { content: [{ content: 'x'.repeat(30), tool_use_id: `toolu_${id}`, type: 'tool_result' }], role: 'user' }, type: 'user' });
    const calling = (id: string) => JSON.stringify({
      message: { id, content: [{ id: `toolu_${id}`, name: 'Read', input: {}, type: 'tool_use' }], model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 4 } },
      requestId: `req_${id}`,
      sessionId: 's1',
      timestamp: '2026-10-02T08:00:00Z',
      type: 'assistant',
    });

    /** The cache's records are frozen: a run that changed one in place would throw. */
    function cachedRecords(store: Store) {
      return async () => {
        const list = await recordCacheOf(store).load(true);
        for (const record of list)
          deepFreeze(record);
        return new Map(list.map(record => [record.key, record]));
      };
    }

    it('adds the result sizes of a message the cache holds, without touching the cached record', async () => {
      const store = new Store(dataDir);
      await appendFile(s1(), `${calling('m5')}\n`);
      await collect({ claudeDir, dataDir, fetchImpl, loadRecords: cachedRecords(store), now: NOW });
      expect((await recordCacheOf(store).load(true)).find(r => r.key === 'm5|req_m5')?.context).toBeUndefined();

      const cached = (await recordCacheOf(store).load(true)).find(r => r.key === 'm5|req_m5')!;
      const before = structuredClone(cached);
      await appendFile(s1(), `${answered('m5')}\n`);
      await collect({ claudeDir, dataDir, fetchImpl, loadRecords: cachedRecords(store), now: NOW + 60_000 });

      expect(cached).toEqual(before);
      expect((await recordCacheOf(store).load(true)).find(r => r.key === 'm5|req_m5')?.context).toEqual({ Read: { chars: 30, images: 0, results: 1 } });
      expect((await store.loadRecords()).get('m5|req_m5')?.context).toEqual({ Read: { chars: 30, images: 0, results: 1 } });
    });

    it('leaves the cache equal to the files when the save fails, even after changing a message it holds', async () => {
      const store = new Store(dataDir);
      await appendFile(s1(), `${calling('m6')}\n`);
      await collect({ claudeDir, dataDir, fetchImpl, loadRecords: cachedRecords(store), now: NOW });
      const held = (await recordCacheOf(store).load(true)).find(r => r.key === 'm6|req_m6')!;
      const before = structuredClone(held);

      await appendFile(s1(), `${answered('m6')}\n`);
      const save = vi.spyOn(Store.prototype, 'saveRecords').mockRejectedValueOnce(new Error('disk full'));
      await expect(collect({ claudeDir, dataDir, fetchImpl, loadRecords: cachedRecords(store), now: NOW + 60_000 })).rejects.toThrow('disk full');
      save.mockRestore();

      expect(held).toEqual(before);
      const cached = await recordCacheOf(store).load(true);
      expect(new Map(cached.map(r => [r.key, r]))).toEqual(await store.loadRecords());
      expect(cached.find(r => r.key === 'm6|req_m6')?.context).toBeUndefined();
    });
  });

  describe('after a scan format bump', () => {
    const OLD_FORMAT = SCAN_FORMAT - 1;
    /** A record imported before the bump: token counts only. */
    const oldRecord = (key: string, output: number) => ({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 1, key, model: 'claude-opus-5-5', output, project: 'proj-a', ts: '2026-10-02T08:00:00Z' });

    /** `m1` is still on disk; `gone`'s transcript was deleted. Every file is marked fully imported. */
    async function seedOldDataDir() {
      const store = new Store(dataDir);
      await store.ensureDir();
      await store.saveRecords(new Map([['m1|req_m1', oldRecord('m1|req_m1', 600)], ['gone|req_gone', oldRecord('gone|req_gone', 50)]]), ['2026-10']);
      const files: Record<string, { mtimeMs: number; offset: number }> = {};
      for (const id of [join('proj-a', 's1.jsonl'), join('proj-a', 'session', 'subagents', 'agent.jsonl')]) {
        const info = await stat(join(claudeDir, 'projects', id));
        files[id] = { mtimeMs: info.mtimeMs, offset: info.size };
      }
      await store.saveScanState({ files, format: OLD_FORMAT });
      return store;
    }

    it('re-reads every transcript once, filling old records and keeping the rest', async () => {
      const store = await seedOldDataDir();
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      const records = await store.loadRecords();
      // The format is written back to the month file; a record whose transcript is gone keeps none.
      expect(records.get('m1|req_m1')).toMatchObject({ format: SCAN_FORMAT, output: 600, sessionId: 's1' });
      expect(records.get('gone|req_gone')).toEqual(oldRecord('gone|req_gone', 50));
      expect(records.has('m2|req_m2')).toBe(true);
      expect((await store.loadScanState()).format).toBe(SCAN_FORMAT);
    });

    it('fills the agent type of subagent records that already have their metadata', async () => {
      const dir = join(claudeDir, 'projects', 'proj-a', 'session', 'subagents');
      await writeFile(join(dir, 'agent.jsonl'), JSON.stringify({ ...JSON.parse(assistantLine('m2', 10)), isSidechain: true }));
      await writeFile(join(dir, 'agent.meta.json'), JSON.stringify({ agentType: 'Explore' }));
      const store = await seedOldDataDir();
      const stored = new Map([['m2|req_m2', { ...oldRecord('m2|req_m2', 10), sessionId: 's1', sidechain: true as const }]]);
      await store.saveRecords(stored, ['2026-10']);
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      expect((await store.loadRecords()).get('m2|req_m2')?.agentType).toBe('Explore');
    });

    it('fills the agent type of records from a subagent a workflow ran', async () => {
      const dir = join(claudeDir, 'projects', 'proj-a', 'session', 'subagents', 'workflows', 'wf_1');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'agent.jsonl'), JSON.stringify({ ...JSON.parse(assistantLine('m3', 10)), isSidechain: true }));
      await writeFile(join(dir, 'agent.meta.json'), JSON.stringify({ agentType: 'reviewer' }));
      const store = await seedOldDataDir();
      const stored = new Map([['m3|req_m3', { ...oldRecord('m3|req_m3', 10), sessionId: 's1', sidechain: true as const }]]);
      await store.saveRecords(stored, ['2026-10']);
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      expect((await store.loadRecords()).get('m3|req_m3')?.agentType).toBe('reviewer');
    });

    it('fills the agent id of subagent records imported without it', async () => {
      const dir = join(claudeDir, 'projects', 'proj-a', 'session', 'subagents');
      await writeFile(join(dir, 'agent.jsonl'), JSON.stringify({ ...JSON.parse(assistantLine('m2', 10)), agentId: 'a1b2', isSidechain: true }));
      const store = await seedOldDataDir();
      const stored = new Map([['m2|req_m2', { ...oldRecord('m2|req_m2', 10), sessionId: 's1', sidechain: true as const }]]);
      await store.saveRecords(stored, ['2026-10']);
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      expect((await store.loadRecords()).get('m2|req_m2')?.agentId).toBe('a1b2');
    });

    it('finds the events of transcripts imported before the bump', async () => {
      const hitFile = join(claudeDir, 'projects', 'proj-a', 's2.jsonl');
      await writeFile(hitFile, `${HIT_LINE}\n`);
      const store = await seedOldDataDir();
      // Marked fully imported, as before the bump: only the re-read can find the hit.
      const { files } = await store.loadScanState();
      const info = await stat(hitFile);
      files[join('proj-a', 's2.jsonl')] = { mtimeMs: info.mtimeMs, offset: info.size };
      await store.saveScanState({ files, format: OLD_FORMAT });
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });
      expect([...(await store.loadEvents()).keys()]).toEqual(['hit-1']);
    });

    it('fills the titles of transcripts read before custom titles and prompts were', async () => {
      const userLine = (sessionId: string, content: string) => JSON.stringify({ message: { content, role: 'user' }, sessionId, type: 'user' });
      const files = {
        // Only the first prompt names this one.
        s3: [userLine('s3', 'Fix the parser'), assistantLine('m3', 10)],
        // Renamed: the stored AI title gives way to the custom one.
        s4: [userLine('s4', 'Plan the export'), JSON.stringify({ aiTitle: 'Export plan', sessionId: 's4', type: 'ai-title' }), JSON.stringify({ customTitle: 'Payroll export', sessionId: 's4', type: 'custom-title' })],
      };
      for (const [name, lines] of Object.entries(files))
        await writeFile(join(claudeDir, 'projects', 'proj-a', `${name}.jsonl`), `${lines.join('\n')}\n`);
      const store = await seedOldDataDir();
      // Marked fully imported under format 9, the last one that read only `ai-title` lines.
      const state = await store.loadScanState();
      for (const name of Object.keys(files)) {
        const info = await stat(join(claudeDir, 'projects', 'proj-a', `${name}.jsonl`));
        state.files[join('proj-a', `${name}.jsonl`)] = { mtimeMs: info.mtimeMs, offset: info.size };
      }
      await store.saveScanState({ ...state, format: 9 });
      await store.saveSessions({ gone: { title: 'Deleted transcript' }, s4: { title: 'Export plan' } });
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      expect(await store.loadSessions()).toEqual({
        gone: { title: 'Deleted transcript' },
        s3: { source: 'prompt', title: 'Fix the parser' },
        s4: { source: 'custom', title: 'Payroll export' },
      });
    });

    it('backs up the message files once, before changing them', async () => {
      const store = await seedOldDataDir();
      const before = await readFile(join(dataDir, 'messages-2026-10.jsonl'), 'utf8');
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW });

      const backup = join(dataDir, `backup-format-${OLD_FORMAT}`);
      expect(await readdir(backup)).toEqual(['messages-2026-10.jsonl']);
      expect(await readFile(join(backup, 'messages-2026-10.jsonl'), 'utf8')).toBe(before);

      // A run that repeats the re-read keeps the first backup as it is.
      await store.saveScanState({ files: {}, format: OLD_FORMAT });
      await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });
      expect(await readFile(join(backup, 'messages-2026-10.jsonl'), 'utf8')).toBe(before);
      expect((await readdir(dataDir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
    });

    it('repeats the re-read when a run fails before writing the new format', async () => {
      const store = await seedOldDataDir();
      const crash = vi.spyOn(Store.prototype, 'saveScanState').mockRejectedValueOnce(new Error('crash'));
      try {
        await expect(collect({ claudeDir, dataDir, fetchImpl, now: NOW })).rejects.toThrow('crash');
      }
      finally {
        crash.mockRestore();
      }
      expect((await store.loadScanState()).format).toBe(OLD_FORMAT);
      const records = await store.loadRecords();
      expect(records.get('m1|req_m1')?.sessionId).toBe('s1');
      expect(records.get('gone|req_gone')).toEqual(oldRecord('gone|req_gone', 50));

      await collect({ claudeDir, dataDir, fetchImpl, now: NOW + 60_000 });
      expect((await store.loadScanState()).format).toBe(SCAN_FORMAT);
      expect(await store.loadRecords()).toEqual(records);
    });
  });
});
