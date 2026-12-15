// @vitest-environment node
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ApiEvent, Snapshot, UsageRecord } from '../src/core/types.ts';

import { Store } from '../src/collector/store.ts';
import { buildBundle, readDataDir } from './share-export.mts';
import { importBundle, listPeople, parseBundle, writeBundle } from './share-import.ts';

/** Strings that name the sender's work: none may reach the bundle. */
const PRIVATE = ['C--Users-alice-secret-project', 'C:\\Users\\alice\\secret-project', 'feature/secret-branch', 'session-uuid-1', 'session-uuid-2', 'agent-uuid', 'msg_secret|req_secret', 'event-uuid', 'mcp__claude_ai_Gmail__search', 'my-private-skill', 'my-custom-agent', 'Fix the login of Acme Corp', 'alice@example.com'];

function record(overrides: Partial<UsageRecord>): UsageRecord {
  return {
    cacheRead: 100,
    cacheWrite1h: 0,
    cacheWrite5m: 20,
    context: { mcp__claude_ai_Gmail__search: { chars: 500, images: 0, results: 1 } },
    cwd: 'C:\\Users\\alice\\secret-project',
    effort: 'high',
    entrypoint: 'cli',
    gitBranch: 'feature/secret-branch',
    input: 10,
    key: 'msg_secret|req_secret',
    model: 'claude-opus-5-5',
    output: 50,
    project: 'C--Users-alice-secret-project',
    sessionId: 'session-uuid-1',
    skill: 'my-private-skill',
    thinking: 5,
    toolInput: { mcp__claude_ai_Gmail__search: 40 },
    tools: { mcp__claude_ai_Gmail__search: 1 },
    ts: '2026-11-03T10:00:00.000Z',
    version: '2.5.0',
    ...overrides,
  };
}

const records: UsageRecord[] = [
  record({}),
  record({ key: 'k2', sessionId: 'session-uuid-1', ts: '2026-11-03T10:05:00.000Z' }),
  record({ agentId: 'agent-uuid', agentType: 'my-custom-agent', key: 'k3', sessionId: 'session-uuid-2', sidechain: true, ts: '2026-12-01T09:00:00.000Z' }),
];
const snapshots: Snapshot[] = [{ fiveHour: 12.5, fiveHourResetsAt: '2026-11-03T14:00:00.000Z', modelCaps: [{ allowance: 50, model: 'Fable', percent: 3 }], rateLimitTier: 'default_claude_max_5x', source: 'endpoint', subscriptionType: 'max', ts: '2026-11-03T10:10:00.000Z', weekly: 4.2, weeklyResetsAt: '2026-11-07T08:00:00.000Z' }];
const events: ApiEvent[] = [{ key: 'event-uuid', kind: 'limit', limitType: 'five_hour', resetsAt: '2026-11-03T14:00:00.000Z', sessionId: 'session-uuid-2', ts: '2026-11-03T12:00:00.000Z' }];

let work: string;
let dataDir: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'cca-share-'));
  dataDir = join(work, 'data');
  await mkdir(dataDir);
  const lines = (items: unknown[]) => items.map(item => `${JSON.stringify(item)}\n`).join('');
  await writeFile(join(dataDir, 'messages-2026-11.jsonl'), lines(records.slice(0, 2)));
  // A torn last line, as a crash mid-append leaves it.
  await writeFile(join(dataDir, 'messages-2026-12.jsonl'), `${lines(records.slice(2))}{"key":`);
  // Keys the export does not know, as a future collector might add: they must stay out.
  const extra = { note: 'alice@example.com' };
  await writeFile(join(dataDir, 'snapshots.jsonl'), lines(snapshots.map(snapshot => ({ ...snapshot, ...extra, modelCaps: snapshot.modelCaps?.map(cap => ({ ...cap, ...extra })) }))));
  await writeFile(join(dataDir, 'events.jsonl'), lines(events.map(event => ({ ...event, text: 'Fix the login of Acme Corp' }))));
  await writeFile(join(dataDir, 'sessions.json'), JSON.stringify({ 'session-uuid-1': { source: 'prompt', title: 'Fix the login of Acme Corp' } }));
  await writeFile(join(dataDir, 'settings.json'), JSON.stringify({ email: 'alice@example.com', endpointEnabled: true, limitThreshold: 95, planHistory: [{ ...extra, from: '2026-10-01T00:00:00.000Z', plan: 'max5', source: 'detected' }] }));
  await writeFile(join(dataDir, 'status.json'), JSON.stringify({ email: 'alice@example.com', subscriptionStartedAt: '2025-04-17T09:30:00.000Z' }));
});

afterEach(async () => {
  await rm(work, { force: true, recursive: true });
});

describe('buildBundle', () => {
  it('keeps nothing that names the sender\'s work', async () => {
    const text = JSON.stringify(buildBundle(await readDataDir(dataDir), 'Europe/Paris'));
    for (const value of PRIVATE)
      expect(text).not.toContain(value);
  });

  it('keeps what the forecasts read, with one label per original', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    expect(bundle.records).toHaveLength(3);
    const [first, second, third] = bundle.records;
    expect(first).toEqual({ cacheRead: 100, cacheWrite1h: 0, cacheWrite5m: 20, effort: 'high', entrypoint: 'cli', input: 10, key: 'm1', model: 'claude-opus-5-5', output: 50, project: 'p1', sessionId: 's1', thinking: 5, ts: '2026-11-03T10:00:00.000Z', version: '2.5.0' });
    expect(second!.sessionId).toBe('s1');
    expect(third).toMatchObject({ agentId: 'a1', project: 'p1', sessionId: 's2', sidechain: true });
    expect(bundle.events).toEqual([{ key: 'e1', kind: 'limit', limitType: 'five_hour', resetsAt: '2026-11-03T14:00:00.000Z', sessionId: 's2', ts: '2026-11-03T12:00:00.000Z' }]);
    expect(bundle.snapshots).toEqual(snapshots);
    expect(bundle.settings).toEqual({ limitThreshold: 95, planHistory: [{ from: '2026-10-01T00:00:00.000Z', plan: 'max5', source: 'detected' }] });
    expect(bundle.subscriptionStartedAt).toBe('2025-04-01T00:00:00.000Z');
    expect(bundle.timeZone).toBe('Europe/Paris');
  });

  it('turns a name of an unexpected shape into other', () => {
    const arn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc';
    const bundle = buildBundle({ events: [], records: [record({ model: arn }), record({ key: 'k2', model: 'claude-opus-5-5[1m]' })], settings: {}, snapshots: [], status: {} }, 'UTC');
    expect(bundle.records.map(shared => shared.model)).toEqual(['other', 'claude-opus-5-5[1m]']);
  });
});

describe('readDataDir', () => {
  it('says where it looked when there is no data dir', async () => {
    await expect(readDataDir(join(work, 'missing'))).rejects.toThrow(`No dashboard data found at ${join(work, 'missing')}`);
  });
});

describe('writeBundle', () => {
  it('writes a data dir the store reads back', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    const target = join(work, 'imported');
    await writeBundle(parseBundle(gzipSync(JSON.stringify(bundle))), target);

    const store = new Store(target);
    expect([...(await store.loadRecords()).values()]).toEqual(bundle.records);
    expect(await store.loadSnapshots()).toEqual(bundle.snapshots);
    expect([...(await store.loadEvents()).values()]).toEqual(bundle.events);
    const settings = await store.loadSettings();
    expect(settings).toMatchObject({ endpointEnabled: false, limitThreshold: 95, planHistory: bundle.settings.planHistory });
    expect(await store.loadStatus()).toEqual({ subscriptionStartedAt: '2025-04-01T00:00:00.000Z' });
  });

  it('refuses a folder that holds anything', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    await expect(writeBundle(bundle, dataDir)).rejects.toThrow('not empty');
  });

  it('refuses a bundle of an unknown format', () => {
    expect(() => parseBundle(Buffer.from(JSON.stringify({ format: 99 })))).toThrow('Unknown share format 99');
  });

  it('refuses a bundle without its lists or with an odd time zone', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    expect(() => parseBundle(Buffer.from(JSON.stringify({ ...bundle, records: undefined })))).toThrow('Not a valid share file');
    expect(() => parseBundle(Buffer.from(JSON.stringify({ ...bundle, records: [{ ...bundle.records[0], ts: '/../../x' }] })))).toThrow('Not a valid share file');
    expect(() => parseBundle(Buffer.from(JSON.stringify({ ...bundle, snapshots: [{ weekly: 1 }] })))).toThrow('Not a valid share file');
    expect(() => parseBundle(Buffer.from(JSON.stringify({ ...bundle, timeZone: '\'; rm -rf ~; \'' })))).toThrow('Not a valid share file');
  });

  it('takes only the plans and thresholds from the bundle\'s settings', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    const crafted = { ...bundle, settings: { ...bundle.settings, endpointEnabled: true, throttleMinutes: 0 } };
    const target = join(work, 'imported');
    await writeBundle(parseBundle(Buffer.from(JSON.stringify(crafted))), target);
    expect(await new Store(target).loadSettings()).toMatchObject({ endpointEnabled: false, throttleMinutes: 15 });
  });
});

describe('importBundle', () => {
  const at = new Date('2026-12-15T10:00:00.000Z');

  it('adds a person, with the time zone their backtest runs in', async () => {
    const collection = join(work, 'collection');
    const dir = await importBundle(buildBundle(await readDataDir(dataDir), 'Europe/Paris'), collection, 'alice', at);
    expect(dir).toBe(join(collection, 'alice'));
    expect(JSON.parse(await readFile(join(dir, 'share.json'), 'utf8'))).toEqual({ importedAt: '2026-12-15T10:00:00.000Z', timeZone: 'Europe/Paris' });
    expect(await listPeople(collection)).toEqual({ people: [{ name: 'alice', dir, timeZone: 'Europe/Paris' }], skipped: [] });
  });

  it('replaces the person\'s earlier import, and only it', async () => {
    const collection = join(work, 'collection');
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    await importBundle(bundle, collection, 'alice', at);
    await importBundle(bundle, collection, 'bob', at);
    await importBundle({ ...bundle, records: bundle.records.slice(0, 1), timeZone: 'Asia/Tokyo' }, collection, 'alice', at);

    expect(await readdir(collection)).toEqual(['alice', 'bob']);
    expect((await new Store(join(collection, 'alice')).loadRecords()).size).toBe(1);
    expect((await new Store(join(collection, 'bob')).loadRecords()).size).toBe(3);
    expect((await listPeople(collection)).people.map(person => person.timeZone)).toEqual(['Asia/Tokyo', 'Europe/Paris']);
  });

  it('never replaces a folder that is not an import', async () => {
    const collection = join(work, 'collection');
    await mkdir(join(collection, 'alice'), { recursive: true });
    await writeFile(join(collection, 'alice', 'notes.txt'), 'keep me');
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    await expect(importBundle(bundle, collection, 'alice', at)).rejects.toThrow('holds something other than an import');
    expect(await readdir(join(collection, 'alice'))).toEqual(['notes.txt']);
    expect(await listPeople(collection)).toEqual({ people: [], skipped: [] });
  });

  it('lists a person whose share.json is unreadable as skipped', async () => {
    const collection = join(work, 'collection');
    await importBundle(buildBundle(await readDataDir(dataDir), 'Europe/Paris'), collection, 'alice', at);
    await mkdir(join(collection, 'bob'));
    await writeFile(join(collection, 'bob', 'share.json'), '{"importedAt":');
    const { people, skipped } = await listPeople(collection);
    expect(people.map(person => person.name)).toEqual(['alice']);
    expect(skipped).toEqual(['bob']);
  });

  it('refuses a name that is not a plain folder name', async () => {
    const bundle = buildBundle(await readDataDir(dataDir), 'Europe/Paris');
    await expect(importBundle(bundle, join(work, 'collection'), '../alice', at)).rejects.toThrow('cannot name a folder');
  });
});

describe('share-export.mts', () => {
  it('writes nothing when the data dir holds no messages', async () => {
    const empty = join(work, 'empty');
    await mkdir(empty);
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'share-export.mts')], { cwd: empty, encoding: 'utf8', env: { ...process.env, CCA_DATA_DIR: empty } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No messages found');
    expect(await readdir(empty)).toEqual([]);
  });

  it('runs alone, copied to an empty folder, and writes one file', async () => {
    const alone = join(work, 'alone');
    await mkdir(alone);
    await copyFile(join(import.meta.dirname, 'share-export.mts'), join(alone, 'share-export.mts'));
    const result = spawnSync(process.execPath, ['share-export.mts'], { cwd: alone, encoding: 'utf8', env: { ...process.env, CCA_DATA_DIR: dataDir } });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Messages: 3, from 2026-11-03 to 2026-12-01');
    expect(result.stdout).toContain('Limit readings: 1');
    expect(result.stdout).toContain('Plans: max5');

    const written = (await readdir(alone)).filter(name => /^cca-share-[\da-f]{8}\.json\.gz$/.test(name));
    expect(written).toHaveLength(1);
    expect(parseBundle(await readFile(join(alone, written[0]!))).records).toHaveLength(3);
  });
});
