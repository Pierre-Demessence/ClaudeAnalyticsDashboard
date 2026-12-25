// @vitest-environment node
import type { AddressInfo } from 'node:net';

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Achievements } from '../core/achievements.ts';
import type { SearchAnswer } from '../core/search.ts';
import type { UpdateChecker, Updater } from './update.ts';

import { acquireLock } from '../collector/lock.ts';
import { Store } from '../collector/store.ts';
import { textKey } from '../core/usageQuery.ts';
import { createApiMiddleware } from './api.ts';
import { UpdateError } from './update.ts';

describe('api routes', () => {
  let root: string;
  let base: string;
  let close: () => void;
  const env = { ...process.env };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'cca-api-'));
    process.env.CCA_DATA_DIR = join(root, 'data');
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
    await mkdir(join(root, 'claude', 'projects'), { recursive: true });
    // Endpoint off: these tests never touch the network or credentials.
    const store = new Store(process.env.CCA_DATA_DIR);
    await store.ensureDir();
    await store.saveSettings({ endpointEnabled: false, limitThreshold: 95, planHistory: [], throttleMinutes: 15, updateCheck: true, weekLimitThreshold: 98 });

    const server = createServer(createApiMiddleware({ deadLockMs: 400, lockWaitMs: 200, refreshWaitMs: 1_500 }));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });

  afterAll(async () => {
    close();
    process.env = env;
    await rm(root, { force: true, recursive: true });
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers }, method: 'POST' });

  it('serves the summary', async () => {
    const response = await fetch(`${base}/summary?tz=Europe/Paris`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ endpointEnabled: false, plan: 'pro', timeZone: 'Europe/Paris' });
  });

  it('answers /summary?collect=0 from the stored data without running the collector', async () => {
    const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
    await rm(statusFile, { force: true });
    const stored = await fetch(`${base}/summary?collect=0`);
    expect(stored.status).toBe(200);
    expect(await stored.json()).toMatchObject({ endpointEnabled: false });
    await expect(readFile(statusFile)).rejects.toThrow();

    // Without the parameter the collector runs and records its status.
    expect((await fetch(`${base}/summary`)).status).toBe(200);
    await expect(readFile(statusFile, 'utf8')).resolves.toContain('lastRunAt');
  });

  it('serves the two widget rows', async () => {
    const response = await fetch(`${base}/widget`);
    expect(response.status).toBe(200);
    const view = await response.json() as Record<string, unknown>;
    expect(view).toMatchObject({ fiveHour: { estimated: false, limit: 95 }, weekly: { estimated: false, limit: 98 } });
    expect(Object.keys(view).sort()).toEqual(['fiveHour', 'generatedAt', 'weekly']);
  });

  it('answers the widget from the stored data without running the collector', async () => {
    // A run can outlast the widget's 10-second timeout; the server's own timer collects.
    const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
    await rm(statusFile, { force: true });
    expect((await fetch(`${base}/widget`)).status).toBe(200);
    await expect(readFile(statusFile)).rejects.toThrow();
  });

  it('runs the collector for the Claude Code hook, answering no content', async () => {
    const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
    await rm(statusFile, { force: true });
    const response = await post('/hook', {});
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    await expect(readFile(statusFile, 'utf8')).resolves.toContain('lastRunAt');
  });

  it('rejects a hook call that is not JSON', async () => {
    const response = await fetch(`${base}/hook`, { body: '{}', method: 'POST' });
    expect(response.status).toBe(415);
  });

  it('saves settings and manual readings', async () => {
    const settings = await post('/settings', { planHistory: [{ from: '2026-01-01T00:00:00Z', plan: 'max5', source: 'manual' }] });
    expect(await settings.json()).toMatchObject({ plan: 'max5' });
    const resetsAt = new Date(Date.now() + 86_400_000).toISOString();
    const reading = await post('/readings', { weekly: 40, weeklyResetsAt: resetsAt });
    expect(await reading.json()).toMatchObject({ current: { source: 'manual', weekly: 40 } });
  });

  it('saves the limit threshold, 95 when settings.json predates it', async () => {
    expect(await (await post('/settings', { limitThreshold: 98 })).json()).toMatchObject({ limitThreshold: 98 });
    await writeFile(join(process.env.CCA_DATA_DIR!, 'settings.json'), JSON.stringify({ endpointEnabled: false, planHistory: [], throttleMinutes: 15 }));
    expect(await (await fetch(`${base}/summary`)).json()).toMatchObject({ limitThreshold: 95 });
  });

  it('reports the update check as on, also when settings.json predates it', async () => {
    await writeFile(join(process.env.CCA_DATA_DIR!, 'settings.json'), JSON.stringify({ endpointEnabled: false, planHistory: [], throttleMinutes: 15 }));
    expect(await (await fetch(`${base}/summary?collect=0`)).json()).toMatchObject({ updateCheck: true });
    expect(await (await post('/settings', { updateCheck: false })).json()).toMatchObject({ updateCheck: false });
    expect(await (await post('/settings', { updateCheck: true })).json()).toMatchObject({ updateCheck: true });
    expect((await post('/settings', { updateCheck: 'no' })).status).toBe(400);
  });

  it('deletes a manual reading only, keeping the removed line', async () => {
    const dir = process.env.CCA_DATA_DIR!;
    const store = new Store(dir);
    const resetsAt = new Date(Date.now() + 86_400_000).toISOString();
    const endpoint = { source: 'endpoint', ts: '2026-10-01T10:00:00.000Z', weekly: 20, weeklyResetsAt: resetsAt };
    const manual = { source: 'manual', ts: '2026-10-01T11:00:00.000Z', weekly: 30, weeklyResetsAt: resetsAt };
    await writeFile(join(dir, 'snapshots.jsonl'), `${[endpoint, manual].map(s => JSON.stringify(s)).join('\n')}\n`);

    // An endpoint reading cannot be deleted, even by its exact time.
    expect((await post('/readings/delete', { ts: endpoint.ts })).status).toBe(404);
    expect((await post('/readings/delete', { ts: 'nope' })).status).toBe(400);
    expect(await store.loadSnapshots()).toHaveLength(2);

    const response = await post('/readings/delete', { ts: manual.ts });
    expect(response.status).toBe(200);
    expect(await store.loadSnapshots()).toEqual([endpoint]);
    expect(await readFile(join(dir, 'deleted-readings.jsonl'), 'utf8')).toBe(`${JSON.stringify(manual)}\n`);
    expect((await post('/readings/delete', { ts: manual.ts })).status).toBe(404);
  });

  it('rejects writes that are not same-origin JSON', async () => {
    const form = await fetch(`${base}/settings`, { body: 'endpointEnabled=true', headers: { 'Content-Type': 'text/plain' }, method: 'POST' });
    expect(form.status).toBe(415);
    expect((await post('/settings', {}, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('/settings', {}, { Origin: 'not a url' })).status).toBe(403);
  });

  it('rejects oversized bodies, invalid values and unknown routes', async () => {
    expect((await post('/settings', { padding: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await post('/readings', { weekly: 300 })).status).toBe(400);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('answers 409 while the collector holds the lock', async () => {
    const release = await acquireLock(process.env.CCA_DATA_DIR!);
    try {
      expect((await post('/settings', { endpointEnabled: false })).status).toBe(409);
      expect((await post('/readings/delete', { ts: '2026-10-01T11:00:00.000Z' })).status).toBe(409);
    }
    finally {
      await release!();
    }
  });

  describe('refresh', () => {
    const dir = () => process.env.CCA_DATA_DIR!;
    const statusFile = () => join(dir(), 'status.json');

    it('runs once the collector run holding the lock finishes', async () => {
      await rm(statusFile(), { force: true });
      const release = await acquireLock(dir());
      setTimeout(() => void release!(), 100);
      expect((await post('/collect', {})).status).toBe(200);
      await expect(readFile(statusFile(), 'utf8')).resolves.toContain('lastRunAt');
    });

    it('waits for a run that keeps its lock alive past the dead-lock delay', async () => {
      const release = await acquireLock(dir(), Date.now(), 20);
      const started = Date.now();
      setTimeout(() => void release!(), 800);
      expect((await post('/collect', {})).status).toBe(200);
      expect(Date.now() - started).toBeGreaterThanOrEqual(750);
    });

    it('takes over the lock of a run that stopped mid-run', async () => {
      // A container stopped mid-run leaves a lock nobody keeps alive, younger than the stale age.
      await writeFile(join(dir(), 'lock'), 'stopped-container');
      await rm(statusFile(), { force: true });
      expect((await post('/collect', {})).status).toBe(200);
      await expect(readFile(statusFile(), 'utf8')).resolves.toContain('lastRunAt');
      await expect(readFile(join(dir(), 'lock'))).rejects.toThrow();
    });

    it('answers 409 when the run holding the lock outlasts the wait', async () => {
      const release = await acquireLock(dir(), Date.now(), 20);
      try {
        expect((await post('/collect', {})).status).toBe(409);
      }
      finally {
        await release!();
      }
    });
  });

  it('applies a settings write that waited for a running collector', async () => {
    const release = await acquireLock(process.env.CCA_DATA_DIR!);
    setTimeout(() => void release!(), 50);
    expect((await post('/settings', { throttleMinutes: 30 })).status).toBe(200);
    expect((await new Store(process.env.CCA_DATA_DIR!).loadSettings()).throttleMinutes).toBe(30);
    expect((await post('/settings', { throttleMinutes: 15 })).status).toBe(200);
  });

  it('titles the conversations of the list', async () => {
    const store = new Store(process.env.CCA_DATA_DIR!);
    const ts = new Date(Date.now() - 60_000).toISOString();
    const record = { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: 'm1|r1', model: 'claude-opus-5-5', output: 1000, project: 'p', sessionId: 's1', ts };
    await store.saveRecords(new Map([[record.key, record]]), [ts.slice(0, 7)]);
    await store.saveSessions({ s1: { title: 'Plan the Breakdown tab' } });
    const view = await (await fetch(`${base}/range?from=${Date.now() - 86_400_000}&to=${Date.now() + 86_400_000}&view=conversations`)).json() as { usage: { conversationList: { name?: string }[] } };
    expect(view.usage.conversationList[0]?.name).toBe('Plan the Breakdown tab');
  });

  it('marks the 5-hour window of a stored rate-limit hit', async () => {
    const store = new Store(process.env.CCA_DATA_DIR!);
    const ts = new Date(Date.now() - 30_000).toISOString();
    await store.saveEvents(new Map([['hit-1', { key: 'hit-1', kind: 'limit', limitType: 'five_hour', ts }]]));
    const view = await (await fetch(`${base}/range?from=${Date.now() - 86_400_000}&to=${Date.now() + 86_400_000}`)).json() as { sessions: { windows: { limitHits?: string[] }[] } };
    expect(view.sessions.windows[0]?.limitHits).toEqual([ts]);
    expect(view.sessions.windows.filter(w => w.limitHits).length).toBe(1);
  });

  describe('range', () => {
    const day = 86_400_000;
    const range = (from: number, to: number, extra = '') => fetch(`${base}/range?from=${from}&to=${to}${extra}`);

    it('serves the numbers of the history tabs over a range, from the stored data', async () => {
      const now = Date.now();
      const response = await range(now - day, now + day, '&tz=Europe/Paris&view=tokens');
      expect(response.status).toBe(200);
      const view = await response.json() as { breakdown: { total: { messages: number } }; planCost: { days: number }; planFit: { weeks: unknown[] }; range: unknown; usage: { chartByWeek: unknown[] } };
      expect(view.range).toEqual({ from: now - day, to: now + day });
      expect(view.breakdown.total.messages).toBe(1);
      expect(view.usage.chartByWeek).toHaveLength(1);
      expect(view.planCost.days).toBeGreaterThan(0);
      expect(view.planFit.weeks).toBeInstanceOf(Array);
    });

    it('answers an empty range with empty views', async () => {
      const view = await (await range(0, day)).json() as { breakdown: { total: unknown }; sessions: { windows: unknown[] } };
      expect(view.breakdown.total).toEqual({ conversations: 0, cost: 0, messages: 0 });
      expect(view.sessions.windows).toEqual([]);
    });

    it('answers 400 for missing, non-numeric, fractional or reversed bounds', async () => {
      for (const query of ['', '?from=1', '?to=1', '?from=a&to=2', '?from=1&to=', '?from=1.5&to=3', '?from=5&to=5', '?from=9&to=2', '?from=0&to=99999999999999'])
        expect((await fetch(`${base}/range${query}`)).status, query).toBe(400);
    });

    it('filters the usage section only, by repeatable project, model and branch', async () => {
      const now = Date.now();
      interface View { breakdown: unknown; planCost: unknown; usage: { chartByWeek: { calls: number; key: string }[] } }
      const tokens = async (extra = '') => await (await range(now - day, now + day, `&view=tokens${extra}`)).json() as View;
      const open = await tokens();
      const callsOf = (view: View) => view.usage.chartByWeek.reduce((sum, row) => sum + row.calls, 0);
      expect(callsOf(open)).toBeGreaterThan(0);

      const models = await tokens('&model=nothing&model=claude-opus-5-5');
      expect(callsOf(models)).toBe(callsOf(open));
      expect(models.breakdown).toEqual(open.breakdown);
      expect(models.planCost).toEqual(open.planCost);

      for (const extra of ['&model=nothing', '&project=nothing', '&branch=nothing', '&model=claude-opus-5-5&project=nothing']) {
        const none = await tokens(extra);
        expect(none.usage.chartByWeek, extra).toEqual([]);
        expect(none.breakdown, extra).toEqual(open.breakdown);
      }
    });

    it('answers the usage queries of the view asked, and none without one', async () => {
      const now = Date.now();
      const usageOf = async (extra: string) => (await (await range(now - day, now + day, extra)).json() as { usage: Record<string, unknown> }).usage;
      expect(await usageOf('')).toEqual({});
      expect(await usageOf('&view=tokens')).toHaveProperty('totals');
      expect(await usageOf('&view=tokens')).not.toHaveProperty('days');
      expect(await usageOf('&view=activity')).toHaveProperty('days');
      expect(await usageOf('&view=activity')).not.toHaveProperty('totals');
      expect(await usageOf('&view=share')).toHaveProperty('days');
      expect(await usageOf('&view=share')).toHaveProperty('totals');
    });

    it('answers the share image and the year in review without running the collector', async () => {
      const now = Date.now();
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      const viewOf = async (view: string) => await (await range(now - day, now + day, `&view=${view}`)).json() as { usage: Record<string, unknown>; year?: unknown };
      expect((await viewOf('share')).usage).toHaveProperty('totals');
      const year = await viewOf('year');
      expect(year.usage).toHaveProperty('yearTotals');
      expect(year).toHaveProperty('year.longestConversationMs');
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('adds the insights section to its view alone, under the filter, without running the collector', async () => {
      const now = Date.now();
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      const viewOf = async (extra: string) => await (await range(now - day, now + day, extra)).json() as { insights?: { cost: number }; usage: Record<string, unknown> };
      const open = await viewOf('&view=insights');
      expect(open.insights!.cost).toBeGreaterThan(0);
      expect(open.usage).toHaveProperty('byAgent');
      expect((await viewOf('&view=insights&model=nothing')).insights!.cost).toBe(0);
      expect(await viewOf('&view=tokens')).not.toHaveProperty('insights');
      expect(await viewOf('')).not.toHaveProperty('insights');
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('adds the tools section to its view alone, under the filter, without running the collector', async () => {
      const now = Date.now();
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      interface View { tools?: { output: { untracked: { tokens: number } } }; usage: Record<string, unknown> }
      const viewOf = async (extra: string) => await (await range(now - day, now + day, extra)).json() as View;
      const open = await viewOf('&view=tools');
      expect(open.tools!.output.untracked.tokens).toBeGreaterThan(0);
      expect(open.usage).toHaveProperty('toolTotals');
      expect((await viewOf('&view=tools&model=nothing')).tools!.output.untracked.tokens).toBe(0);
      expect(await viewOf('&view=tokens')).not.toHaveProperty('tools');
      expect(await viewOf('')).not.toHaveProperty('tools');
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('adds the models section to its view alone, under the filter, without running the collector', async () => {
      const now = Date.now();
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      interface View { models?: { models: { calls: number; model: string }[] }; usage: Record<string, unknown> }
      const viewOf = async (extra: string) => await (await range(now - day, now + day, extra)).json() as View;
      const open = await viewOf('&view=models');
      expect(open.models!.models).toMatchObject([{ calls: 1, model: 'claude-opus-5-5' }]);
      expect(open.usage).toHaveProperty('projectOptions');
      expect(open.usage).not.toHaveProperty('modelOptions');
      expect((await viewOf('&view=models&project=nothing')).models!.models).toEqual([]);
      expect(await viewOf('&view=tokens')).not.toHaveProperty('models');
      expect(await viewOf('')).not.toHaveProperty('models');
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('answers a project page over the page\'s project, without a name for an unknown key', async () => {
      const now = Date.now();
      // An older call with input, so the usual cache hit has a value: 3 of its 4 input tokens read from the cache.
      const old = { cacheRead: 3, cacheWrite1h: 0, cacheWrite5m: 0, input: 1, key: 'old|1', model: 'claude-opus-5-5', output: 1, project: 'p', ts: '2020-01-10T10:00:00Z' };
      await new Store(process.env.CCA_DATA_DIR!).saveRecords(new Map([[old.key, old]]), ['2020-01']);
      interface View { project?: { name: string; path: string; usualCacheHit?: number }; usage: { totals: { calls: number }[] } }
      const pageOf = async (key: string, from = now - day, to = now + day) => await (await range(from, to, `&view=project&page=${key}`)).json() as View;
      const known = await pageOf(textKey('p'));
      expect(known.project).toEqual({ name: 'p', path: 'p', usualCacheHit: 0.75 });
      expect(known.usage.totals).toMatchObject([{ calls: 1 }]);
      // A range without a call of the project still names it.
      const quiet = await pageOf(textKey('p'), 0, day);
      expect(quiet.project).toEqual(known.project);
      expect(quiet.usage.totals).toEqual([]);
      const unknown = await pageOf('nothing');
      expect(unknown).not.toHaveProperty('project');
      expect(unknown.usage.totals).toEqual([]);
    });

    it('answers 400 for a project page without one page key, and for a page on another view', async () => {
      for (const extra of ['&view=project', '&view=project&page=', `&view=project&page=${'x'.repeat(201)}`, '&view=project&page=a&page=b', '&page=a', '&view=tokens&page=a'])
        expect((await range(0, day, extra)).status, extra.slice(0, 40)).toBe(400);
      for (const extra of [`&view=project&page=${'x'.repeat(200)}`, '&view=projects', '&view=conversations'])
        expect((await range(0, day, extra)).status, extra.slice(0, 40)).toBe(200);
    });

    it('compares with the period of prevFrom and prevTo', async () => {
      const now = Date.now();
      const previousCalls = async (extra: string) => (await (await range(now + 2 * day, now + 3 * day, `&view=tokens${extra}`)).json() as { usage: { previousTotals?: { calls: number }[] } }).usage.previousTotals?.[0]?.calls;
      expect(await previousCalls(`&prevFrom=${now - day}&prevTo=${now + day}`)).toBe(1);
      expect(await previousCalls('')).toBeUndefined();
    });

    it('answers 400 for an unknown view, or a previous period given by halves or invalid', async () => {
      for (const extra of ['&view=', '&view=weeks', '&view=Tokens', '&prevFrom=1', '&prevTo=2', '&prevFrom=&prevTo=2', '&prevFrom=a&prevTo=2', '&prevFrom=1.5&prevTo=3', '&prevFrom=5&prevTo=5', '&prevFrom=9&prevTo=2', '&prevFrom=0&prevTo=99999999999999'])
        expect((await range(0, day, extra)).status, extra).toBe(400);
      expect((await range(0, day, '&view=activity&prevFrom=1&prevTo=2')).status).toBe(200);
    });

    it('answers 400 for an empty filter value, one over 200 characters or more than 100 values of a kind', async () => {
      const tooMany = Array.from({ length: 101 }, (_, i) => `&project=p${i}`).join('');
      const atLimit = Array.from({ length: 100 }, (_, i) => `&project=p${i}`).join('');
      for (const extra of ['&project=', '&model=', '&branch=', `&model=${'x'.repeat(201)}`, tooMany])
        expect((await range(0, day, extra)).status, extra.slice(0, 40)).toBe(400);
      for (const extra of [`&branch=${'x'.repeat(200)}`, atLimit])
        expect((await range(0, day, extra)).status, extra.slice(0, 40)).toBe(200);
    });

    it('does not run the collector', async () => {
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      expect((await range(0, day)).status).toBe(200);
      await expect(readFile(statusFile)).rejects.toThrow();
    });
  });

  describe('conversation', () => {
    const conversation = (query: string) => fetch(`${base}/conversation${query}`);

    beforeAll(async () => {
      const store = new Store(process.env.CCA_DATA_DIR!);
      const call = (key: string, ts: string, cacheRead: number) => ({ cacheRead, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key, model: 'claude-opus-5-5', output: 10, project: 'p', sessionId: 'page-1', ts });
      const calls = [call('c|1', '2021-03-01T10:00:00Z', 900), call('c|2', '2021-03-01T10:02:00Z', 100)];
      await store.saveRecords(new Map(calls.map(record => [record.key, record])), ['2021-03']);
      await store.saveSessions({ 'page-1': { title: 'Read the whole of it' } });
      await store.saveEvents(new Map([['c-1', { key: 'c-1', kind: 'compaction', sessionId: 'page-1', ts: '2021-03-01T10:01:00Z' }]]));
    });

    it('serves one conversation whole, from the stored data, whatever range and filters are asked', async () => {
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      const response = await conversation('?key=page-1');
      expect(response.status).toBe(200);
      const page = await response.json() as Record<string, unknown>;
      expect(page).toMatchObject({ compactions: [1], sessionId: 'page-1', title: 'Read the whole of it', totals: { calls: 2, output: 20 } });
      expect(page.calls).toHaveLength(2);
      expect(await (await conversation('?key=page-1&from=0&to=1&model=nothing')).json()).toEqual(page);
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('answers 404 for a session without a stored call', async () => {
      for (const key of ['nothing', '__proto__', 'constructor']) {
        const response = await conversation(`?key=${key}`);
        expect(response.status, key).toBe(404);
        expect(await response.json()).toEqual({ error: 'No such conversation.' });
      }
    });

    it('answers 400 without one key of at most 200 characters', async () => {
      for (const query of ['', '?key=', `?key=${'x'.repeat(201)}`, '?key=page-1&key=page-1'])
        expect((await conversation(query)).status, query.slice(0, 40)).toBe(400);
      expect((await conversation(`?key=${'x'.repeat(200)}`)).status).toBe(404);
    });

    it('takes GET alone', async () => {
      expect((await post('/conversation?key=page-1', {})).status).toBe(404);
    });
  });

  describe('search', () => {
    const search = (query = '') => fetch(`${base}/search${query}`);

    it('names every stored project and conversation, from the stored data', async () => {
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      const response = await search('?tz=Europe/Paris');
      expect(response.status).toBe(200);
      const answer = await response.json() as SearchAnswer;
      // The conversation stored in 2021 above, older than any range.
      expect(answer.conversations).toContainEqual(expect.objectContaining({ sessionId: 'page-1', title: 'Read the whole of it' }));
      expect(answer.projects).toContainEqual(expect.objectContaining({ name: 'p', key: textKey('p') }));
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('answers 400 for any parameter but the time zone, a typed text included', async () => {
      for (const query of ['?q=read', '?query=', '?from=1&to=2', '?tz=UTC&key=page-1'])
        expect((await search(query)).status, query).toBe(400);
      expect((await search()).status).toBe(200);
    });

    it('takes GET alone', async () => {
      expect((await post('/search', {})).status).toBe(404);
    });
  });

  describe('achievements', () => {
    const achievements = (query = '') => fetch(`${base}/achievements${query}`);

    it('counts the tracks over the stored data, without running the collector', async () => {
      const statusFile = join(process.env.CCA_DATA_DIR!, 'status.json');
      await rm(statusFile, { force: true });
      const response = await achievements('?tz=Europe/Paris');
      expect(response.status).toBe(200);
      const { tracks } = await response.json() as Achievements;
      expect(tracks.map(track => track.id)).toEqual(expect.arrayContaining(['tokens', 'streak']));
      expect(tracks.find(track => track.id === 'conversations')!.value).toBeGreaterThan(0);
      await expect(readFile(statusFile)).rejects.toThrow();
    });

    it('counts a day the weekly limit took in the streak', async () => {
      const store = new Store(process.env.CCA_DATA_DIR!);
      const calls = ['2019-05-09', '2019-05-10'].map(day => ({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: day, model: 'claude-opus-5-5', output: 1, project: 'p', sessionId: day, ts: `${day}T12:00:00Z` }));
      await store.saveRecords(new Map(calls.map(record => [record.key, record])), ['2019-05']);
      // Hit after the last call of 10 May: 11 to 16 May have none and could have none.
      await store.saveEvents(new Map([['blocked', { key: 'blocked', kind: 'limit', limitType: 'seven_day', resetsAt: '2019-05-17T00:00:00Z', ts: '2019-05-10T13:00:00Z' }]]));
      const { tracks } = await (await achievements('?tz=UTC')).json() as Achievements;
      expect(tracks.find(track => track.id === 'streak')!.value).toBe(8);
    });

    it('answers 400 for any parameter but the time zone', async () => {
      for (const query of ['?from=1&to=2', '?view=year', '?tz=UTC&key=page-1'])
        expect((await achievements(query)).status, query).toBe(400);
      expect((await achievements()).status).toBe(200);
    });

    it('takes GET alone', async () => {
      expect((await post('/achievements', {})).status).toBe(404);
    });
  });

  describe('gET /version', () => {
    let versionBase: string;
    let closeVersion: () => void;
    const checker = { check: vi.fn(async () => {}), newer: vi.fn((): string | undefined => '0.7.0') };

    beforeAll(async () => {
      const server = createServer(createApiMiddleware({ versionInfo: { checker: checker as unknown as UpdateChecker, install: 'npm', version: '0.6.2' } }));
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      versionBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      closeVersion = () => server.close();
    });

    afterAll(() => closeVersion());

    const setCheck = (updateCheck: boolean) => fetch(`${versionBase}/settings`, { body: JSON.stringify({ updateCheck }), headers: { 'Content-Type': 'application/json' }, method: 'POST' });

    it('answers 404 where the server has no version', async () => {
      expect((await fetch(`${base}/version`)).status).toBe(404);
    });

    it('reports the version, the install and a newer version while the check is on', async () => {
      await setCheck(true);
      expect(await (await fetch(`${versionBase}/version`)).json()).toEqual({ install: 'npm', latest: '0.7.0', version: '0.6.2' });
    });

    it('drops the newer version at once when the check is turned off, keeping the version', async () => {
      await setCheck(false);
      expect(await (await fetch(`${versionBase}/version`)).json()).toEqual({ install: 'npm', version: '0.6.2' });
      await setCheck(true);
    });

    it('omits latest when nothing newer was found', async () => {
      checker.newer.mockReturnValueOnce(undefined);
      expect(await (await fetch(`${versionBase}/version`)).json()).toEqual({ install: 'npm', version: '0.6.2' });
    });

    it('tells the checker after a settings save, so turning the check on asks npm at once', async () => {
      checker.check.mockClear();
      await setCheck(true);
      expect(checker.check).toHaveBeenCalledTimes(1);
    });
  });

  describe('pOST /update-check', () => {
    const checker = { check: vi.fn(async () => {}), checkNow: vi.fn(async () => true), newer: vi.fn((): string | undefined => '0.7.0') };
    let checkBase: string;
    let closeCheck: () => void;

    beforeAll(async () => {
      const server = createServer(createApiMiddleware({ versionInfo: { checker: checker as unknown as UpdateChecker, install: 'npm', version: '0.6.2' } }));
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      checkBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      closeCheck = () => server.close();
    });

    const setCheck = (updateCheck: boolean) => fetch(`${checkBase}/settings`, { body: JSON.stringify({ updateCheck }), headers: { 'Content-Type': 'application/json' }, method: 'POST' });

    beforeEach(async () => {
      checker.checkNow.mockReset().mockResolvedValue(true);
      checker.newer.mockReturnValue('0.7.0');
      await setCheck(true);
    });

    afterAll(() => closeCheck());

    const post = (headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
      fetch(`${checkBase}/update-check`, { body: '{}', headers, method: 'POST' });

    it('asks npm now and answers like GET /version', async () => {
      const response = await post();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ install: 'npm', latest: '0.7.0', version: '0.6.2' });
      expect(checker.checkNow).toHaveBeenCalledOnce();
    });

    it('omits latest when nothing newer is out', async () => {
      checker.newer.mockReturnValue(undefined);
      expect(await (await post()).json()).toEqual({ install: 'npm', version: '0.6.2' });
    });

    it('answers 502 when npm did not answer', async () => {
      checker.checkNow.mockResolvedValue(false);
      const response = await post();
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'npm did not answer' });
    });

    it('answers 409, without asking npm, while the check is off', async () => {
      await setCheck(false);
      expect((await post()).status).toBe(409);
      expect(checker.checkNow).not.toHaveBeenCalled();
    });

    it('answers 409 where the server has no checker', async () => {
      expect((await fetch(`${base}/update-check`, { body: '{}', headers: { 'Content-Type': 'application/json' }, method: 'POST' })).status).toBe(409);
    });

    it('keeps the API\'s POST rules', async () => {
      expect((await post({ 'Content-Type': 'text/plain' })).status).toBe(415);
      expect((await post({ 'Content-Type': 'application/json', 'Origin': 'http://evil.example' })).status).toBe(403);
      expect(checker.checkNow).not.toHaveBeenCalled();
    });
  });

  describe('pOST /update', () => {
    const checker = { check: vi.fn(async () => {}), newer: vi.fn((): string | undefined => '0.7.0') };
    const updater = { update: vi.fn(async (_latest: string) => {}) };
    let updateBase: string;
    let closeUpdate: () => void;
    let install: 'docker' | 'npm' = 'npm';

    beforeAll(async () => {
      const server = createServer((req, res) => createApiMiddleware({ versionInfo: { checker: checker as unknown as UpdateChecker, install, updater: updater as unknown as Updater, version: '0.6.3' } })(req, res));
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      updateBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      closeUpdate = () => server.close();
    });

    beforeEach(() => {
      install = 'npm';
      checker.newer.mockReturnValue('0.7.0');
      updater.update.mockReset().mockResolvedValue(undefined);
    });

    afterAll(() => closeUpdate());

    const post = (body: unknown = {}, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
      fetch(`${updateBase}/update`, { body: JSON.stringify(body), headers, method: 'POST' });
    const setCheck = (updateCheck: boolean) => fetch(`${updateBase}/settings`, { body: JSON.stringify({ updateCheck }), headers: { 'Content-Type': 'application/json' }, method: 'POST' });

    it('installs the version the check found and answers 202', async () => {
      const response = await post();
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ version: '0.7.0' });
      expect(updater.update).toHaveBeenCalledExactlyOnceWith('0.7.0');
    });

    it('takes no input from the request: a version it names is ignored', async () => {
      await post({ latest: '9.9.9', version: '9.9.9' });
      expect(updater.update).toHaveBeenCalledExactlyOnceWith('0.7.0');
    });

    it('keeps the API\'s POST rules', async () => {
      expect((await post({}, { 'Content-Type': 'text/plain' })).status).toBe(415);
      expect((await post({}, { 'Content-Type': 'application/json', 'Origin': 'http://evil.example' })).status).toBe(403);
      expect(updater.update).not.toHaveBeenCalled();
    });

    it('answers 409 when the check found nothing newer', async () => {
      checker.newer.mockReturnValue(undefined);
      expect((await post()).status).toBe(409);
      expect(updater.update).not.toHaveBeenCalled();
    });

    it('answers 409 on any install but a global npm one', async () => {
      install = 'docker';
      expect((await post()).status).toBe(409);
      expect(updater.update).not.toHaveBeenCalled();
    });

    it('answers 409 while the check is off', async () => {
      await setCheck(false);
      try {
        expect((await post()).status).toBe(409);
      }
      finally {
        await setCheck(true);
      }
      expect(updater.update).not.toHaveBeenCalled();
    });

    it('answers 409 while another update runs', async () => {
      updater.update.mockRejectedValue(new UpdateError('busy', 'An update is already running'));
      const response = await post();
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'An update is already running' });
    });

    it('answers 502 with the reason when the install fails', async () => {
      updater.update.mockRejectedValue(new UpdateError('failed', 'npm needs admin rights'));
      const response = await post();
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: 'npm needs admin rights' });
    });
  });

  it('reads a month file again only when it changed between two requests', async () => {
    const store = new Store(process.env.CCA_DATA_DIR!);
    const reads = vi.spyOn(Store.prototype, 'loadMessageFile');
    const view = async () => (await (await fetch(`${base}/range?from=${Date.parse('2026-02-01T00:00:00Z')}&to=${Date.parse('2026-03-01T00:00:00Z')}`)).json() as { breakdown: { total: { messages: number } } }).breakdown.total.messages;
    const record = (key: string, ts: string) => ({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key, model: 'claude-opus-5-5', output: 1000, project: 'p', ts });
    try {
      await store.saveRecords(new Map([['feb1', record('feb1', '2026-02-10T10:00:00Z')]]), ['2026-02']);
      expect(await view()).toBe(1);
      reads.mockClear();
      expect(await view()).toBe(1);
      expect(reads).not.toHaveBeenCalled();
      await store.saveRecords(new Map([['feb1', record('feb1', '2026-02-10T10:00:00Z')], ['feb2', record('feb2', '2026-02-11T10:00:00Z')]]), ['2026-02']);
      expect(await view()).toBe(2);
      expect(reads.mock.calls.map(([name]) => name)).toEqual(['messages-2026-02.jsonl']);
    }
    finally {
      reads.mockRestore();
      await rm(join(process.env.CCA_DATA_DIR!, 'messages-2026-02.jsonl'), { force: true });
    }
  });
});
