import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

import { Buffer } from 'node:buffer';

import type { Range } from '../core/range.ts';
import type { SummaryInput } from '../core/summary.ts';
import type { Plan, PlanPeriod, Settings, Snapshot } from '../core/types.ts';
import type { UsageView } from '../core/usageQueries.ts';
import type { VersionInfo } from './update.ts';

import { collect } from '../collector/collect.ts';
import { DEAD_LOCK_MS, waitForLock } from '../collector/lock.ts';
import { recordCacheOf } from '../collector/recordCache.ts';
import { claudeDir, dataDir, Store } from '../collector/store.ts';
import { buildAchievements } from '../core/achievements.ts';
import { buildConversation } from '../core/conversation.ts';
import { PLANS } from '../core/plans.ts';
import { MAX_RANGE_MS } from '../core/range.ts';
import { buildRanged } from '../core/ranged.ts';
import { indexOf } from '../core/recordIndex.ts';
import { buildSearch } from '../core/search.ts';
import { buildSummary, prepareSummary } from '../core/summary.ts';
import { USAGE_VIEWS } from '../core/usageQueries.ts';
import { MAX_FILTER_VALUE_LENGTH, MAX_FILTER_VALUES } from '../core/usageQuery.ts';
import { widgetView } from '../core/widget.ts';
import { UpdateError } from './update.ts';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_RESET_AHEAD_MS = 7 * 86_400_000 + 60_000;
/** A collector run takes about a second, longer only while the endpoint call is slow. */
const LOCK_WAIT_MS = 5_000;
/** Refresh waits out a slow run (a 15-second endpoint call, a full Docker scan) and a dead lock. */
const REFRESH_WAIT_MS = 60_000;
/** The endpoint shares Claude Code's rate limit: never poll faster than the 15-minute default. */
const MIN_THROTTLE_MINUTES = 15;
const MAX_THROTTLE_MINUTES = 1440;
/** As often as the taskbar widget polls; the endpoint keeps its own throttle. */
const COLLECT_EVERY_MS = 60_000;

/**
 * Between full scans the collector looks only at recently changed transcripts, which a
 * Docker bind mount lists in under a second instead of five. The hourly full scan catches
 * a conversation picked up again after a long pause.
 */
const FULL_SCAN_EVERY_MS = 3_600_000;

/** Wraps `run` so that it scans in full when this process has not for an hour (or ever), per data dir. */
export function scheduleFullScans(run: typeof collect = collect): typeof collect {
  const lastFullScan = new Map<string, number>();
  return async (options) => {
    const now = options.now ?? Date.now();
    const last = lastFullScan.get(options.dataDir);
    const fullScan = last === undefined || now - last >= FULL_SCAN_EVERY_MS;
    const result = await run({ ...options, fullScan, now });
    // A run skipped by the lock, or one that failed, scanned nothing.
    if (fullScan && !result.skipped)
      lastFullScan.set(options.dataDir, now);
    return result;
  };
}

/** A collector run that starts from the records the server already holds, not from the month files. */
export const collectFromCache: typeof collect = options => collect({
  ...options,
  loadRecords: async () => new Map((await recordCacheOf(new Store(options.dataDir)).load(true)).map(record => [record.key, record])),
});

const collectOnSchedule = scheduleFullScans(collectFromCache);

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * Rejects cross-site writes: a web page can make the browser POST to
 * localhost, but cannot send `application/json` cross-origin without a
 * preflight, and its Origin would not match the Host.
 */
export function assertSameOriginJson(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new HttpError(415, 'Expected application/json');
  const origin = req.headers.origin;
  if (origin && URL.parse(origin)?.host !== req.headers.host)
    throw new HttpError(403, 'Cross-origin request');
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  assertSameOriginJson(req);
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES)
      throw new HttpError(413, 'Body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

const isIso = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isPercent = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100;

function validTimeZone(value: string | null): string {
  if (value) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
      return value;
    }
    catch {}
  }
  return 'UTC';
}

/** Validates a settings update; only known fields with valid values are kept. */
export function parseSettingsUpdate(body: unknown, current: Settings): Settings {
  const update = body as { endpointEnabled?: unknown; limitThreshold?: unknown; planHistory?: unknown; throttleMinutes?: unknown; updateCheck?: unknown; weekLimitThreshold?: unknown } | null;
  const next = { ...current };
  if (update?.endpointEnabled !== undefined) {
    if (typeof update.endpointEnabled !== 'boolean')
      throw new HttpError(400, 'endpointEnabled must be a boolean');
    next.endpointEnabled = update.endpointEnabled;
  }
  if (update?.updateCheck !== undefined) {
    if (typeof update.updateCheck !== 'boolean')
      throw new HttpError(400, 'updateCheck must be a boolean');
    next.updateCheck = update.updateCheck;
  }
  if (update?.limitThreshold !== undefined) {
    if (!Number.isInteger(update.limitThreshold) || (update.limitThreshold as number) < 50 || (update.limitThreshold as number) > 100)
      throw new HttpError(400, 'limitThreshold must be a whole percentage from 50 to 100');
    next.limitThreshold = update.limitThreshold as number;
  }
  if (update?.weekLimitThreshold !== undefined) {
    if (!Number.isInteger(update.weekLimitThreshold) || (update.weekLimitThreshold as number) < 50 || (update.weekLimitThreshold as number) > 100)
      throw new HttpError(400, 'weekLimitThreshold must be a whole percentage from 50 to 100');
    next.weekLimitThreshold = update.weekLimitThreshold as number;
  }
  if (update?.throttleMinutes !== undefined) {
    const minutes = update.throttleMinutes;
    if (!Number.isInteger(minutes) || (minutes as number) < MIN_THROTTLE_MINUTES || (minutes as number) > MAX_THROTTLE_MINUTES)
      throw new HttpError(400, `throttleMinutes must be a whole number from ${MIN_THROTTLE_MINUTES} to ${MAX_THROTTLE_MINUTES}`);
    next.throttleMinutes = minutes as number;
  }
  if (update?.planHistory !== undefined) {
    if (!Array.isArray(update.planHistory))
      throw new HttpError(400, 'planHistory must be an array');
    next.planHistory = update.planHistory.map((entry: unknown): PlanPeriod => {
      const period = entry as Partial<PlanPeriod> | null;
      if (!period || !PLANS.includes(period.plan as Plan) || !isIso(period.from) || (period.source !== 'manual' && period.source !== 'detected'))
        throw new HttpError(400, 'Invalid plan period');
      return { from: new Date(period.from).toISOString(), plan: period.plan as Plan, source: period.source };
    }).sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  }
  return next;
}

/** Validates a manual `/usage` reading. */
export function parseManualReading(body: unknown, now: number): Snapshot {
  const reading = body as { claudeCodeShare?: unknown; fiveHour?: unknown; weekly?: unknown; weeklyResetsAt?: unknown } | null;
  if (!isPercent(reading?.weekly))
    throw new HttpError(400, 'weekly must be a percentage');
  // The weekly window is 7 days: a later reset is a typo that would skew every chart.
  if (!isIso(reading.weeklyResetsAt) || Date.parse(reading.weeklyResetsAt) <= now || Date.parse(reading.weeklyResetsAt) > now + MAX_RESET_AHEAD_MS)
    throw new HttpError(400, 'weeklyResetsAt must be within the next 7 days');
  const snapshot: Snapshot = {
    source: 'manual',
    ts: new Date(now).toISOString(),
    weekly: reading.weekly,
    weeklyResetsAt: new Date(Math.round(Date.parse(reading.weeklyResetsAt) / 60_000) * 60_000).toISOString(),
  };
  if (reading.fiveHour !== undefined) {
    if (!isPercent(reading.fiveHour))
      throw new HttpError(400, 'fiveHour must be a percentage');
    snapshot.fiveHour = reading.fiveHour;
  }
  if (reading.claudeCodeShare !== undefined) {
    if (!isPercent(reading.claudeCodeShare))
      throw new HttpError(400, 'claudeCodeShare must be a percentage');
    snapshot.claudeCodeShare = reading.claudeCodeShare;
  }
  return snapshot;
}

/** Runs a write while holding the collector lock, so a running collector cannot overwrite it. */
async function underLock(store: Store, waitMs: number, write: () => Promise<void>): Promise<void> {
  await store.ensureDir();
  const release = await waitForLock(store.dir, waitMs);
  if (!release)
    throw new HttpError(409, 'The collector is busy; try again in a few seconds');
  try {
    await write();
  }
  finally {
    await release();
  }
}

/** `fresh`: the caller has just run the collector, so the records must be read after that. */
async function loadInput(store: Store, timeZone: string, fresh = false) {
  const [records, events, snapshots, settings, status, titles] = await Promise.all([
    // Kept between requests: only the month files that changed are read again.
    recordCacheOf(store).load(fresh),
    store.loadEvents(),
    store.loadSnapshots(),
    store.loadSettings(),
    store.loadStatus(),
    store.loadSessions(),
  ]);
  const input: SummaryInput = {
    endpointEnabled: settings.endpointEnabled,
    events: [...events.values()],
    limitThreshold: settings.limitThreshold,
    now: Date.now(),
    planHistory: settings.planHistory,
    records,
    snapshots,
    subscriptionStart: status.subscriptionStartedAt ? Date.parse(status.subscriptionStartedAt) : undefined,
    throttleMinutes: settings.throttleMinutes,
    timeZone,
    titles,
    updateCheck: settings.updateCheck,
    weekLimitThreshold: settings.weekLimitThreshold,
  };
  return { input, status };
}

async function summary(store: Store, timeZone: string, fresh = false) {
  const { input, status } = await loadInput(store, timeZone, fresh);
  return { ...buildSummary(input), status };
}

/** A whole number of milliseconds from the query string; anything else is a client error. */
function boundOf(value: string | null, name: string): number {
  const bound = value === null || value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isSafeInteger(bound))
    throw new HttpError(400, `${name} must be a whole number of milliseconds`);
  return bound;
}

/** The values of a repeatable filter parameter; an empty or oversized value, or too many of them, is a client error. */
function filterValues(query: URLSearchParams, name: string): string[] | undefined {
  const values = query.getAll(name);
  if (values.length > MAX_FILTER_VALUES)
    throw new HttpError(400, `${name} takes at most ${MAX_FILTER_VALUES} values`);
  for (const value of values) {
    if (value === '')
      throw new HttpError(400, `${name} must not be empty`);
    if (value.length > MAX_FILTER_VALUE_LENGTH)
      throw new HttpError(400, `${name} values are at most ${MAX_FILTER_VALUE_LENGTH} characters`);
  }
  return values.length > 0 ? values : undefined;
}

/** The span of two bounds of the query string; a missing, reversed or too long one is a client error. */
function spanOf(query: URLSearchParams, fromName: string, toName: string): Range {
  const from = boundOf(query.get(fromName), fromName);
  const to = boundOf(query.get(toName), toName);
  if (from >= to)
    throw new HttpError(400, `${fromName} must be before ${toName}`);
  if (to - from > MAX_RANGE_MS)
    throw new HttpError(400, 'The range is too long');
  return { from, to };
}

/** The view whose usage queries are asked; none when the parameter is absent. */
function viewOf(query: URLSearchParams): UsageView | undefined {
  const value = query.get('view');
  if (value === null)
    return undefined;
  const view = USAGE_VIEWS.find(known => known === value);
  if (!view)
    throw new HttpError(400, `view must be one of ${USAGE_VIEWS.join(', ')}`);
  return view;
}

/** The project key of a project page: `view=project` takes exactly one, and no other view any. */
function pageOf(query: URLSearchParams, view: UsageView | undefined): string | undefined {
  const values = query.getAll('page');
  if (view !== 'project') {
    if (values.length > 0)
      throw new HttpError(400, 'page goes with view=project');
    return undefined;
  }
  const [value] = values;
  if (values.length !== 1 || !value || value.length > MAX_FILTER_VALUE_LENGTH)
    throw new HttpError(400, `view=project takes one page, a project key of at most ${MAX_FILTER_VALUE_LENGTH} characters`);
  return value;
}

/**
 * The history tabs' numbers over `from`–`to` (ms, `to` excluded), from the stored data only. `view` picks the usage
 * queries answered, `insights`, `models`, `tools` and `year` adding a section of their own, and `prevFrom`–`prevTo` (both
 * or neither) the period they compare with; `project`, `model` and `branch` (keys, each repeatable) filter the `usage`,
 * `insights`, `models` and `tools` sections alone, and `page` (a project key) narrows `usage` to a project page's project.
 */
async function ranged(store: Store, timeZone: string, query: URLSearchParams) {
  const range = spanOf(query, 'from', 'to');
  const previous = query.has('prevFrom') || query.has('prevTo') ? spanOf(query, 'prevFrom', 'prevTo') : undefined;
  const view = viewOf(query);
  const page = pageOf(query, view);
  const filter = { branches: filterValues(query, 'branch'), models: filterValues(query, 'model'), projects: filterValues(query, 'project') };
  return buildRanged((await loadInput(store, timeZone)).input, range, filter, { page, previous, view });
}

/** One conversation call by call, from the stored data only; `key` is its session id. */
async function conversation(store: Store, query: URLSearchParams) {
  const values = query.getAll('key');
  const [key] = values;
  if (values.length !== 1 || !key || key.length > MAX_FILTER_VALUE_LENGTH)
    throw new HttpError(400, `key must be one session id of at most ${MAX_FILTER_VALUE_LENGTH} characters`);
  const [records, events, titles] = await Promise.all([recordCacheOf(store).load(), store.loadEvents(), store.loadSessions()]);
  const page = buildConversation(indexOf(records), key, [...events.values()], titles[key]?.title);
  if (!page)
    throw new HttpError(404, 'No such conversation.');
  return page;
}

/** For a route over all the stored data, which takes no parameter but the time zone every request carries. */
function assertOnlyTimeZone(query: URLSearchParams, route: string): void {
  if ([...query.keys()].some(name => name !== 'tz'))
    throw new HttpError(400, `${route} takes no parameter`);
}

/** Every achievement track, from the stored data only. */
async function achievements(store: Store, query: URLSearchParams, timeZone: string) {
  assertOnlyTimeZone(query, 'achievements');
  // The summary's input, for the days the weekly limit took.
  const { blockedDays, index } = prepareSummary((await loadInput(store, timeZone)).input);
  return buildAchievements(index, blockedDays(), timeZone);
}

/**
 * Every stored project and conversation, for Browse's search, from the stored data only. It takes no parameter but
 * the time zone every request carries: the typed text is matched in the browser and never sent.
 */
async function search(store: Store, query: URLSearchParams) {
  assertOnlyTimeZone(query, 'search');
  const [records, titles] = await Promise.all([recordCacheOf(store).load(), store.loadSessions()]);
  return buildSearch(indexOf(records), titles);
}

interface ApiOptions {
  /** How long a lock left unchanged has no live holder (`waitForLock`). */
  deadLockMs: number;
  /** How long a write waits for a collector run. */
  lockWaitMs: number;
  /** How long Refresh waits for a collector run. */
  refreshWaitMs: number;
  /** What `GET /api/version` reports; without it that route answers 404. */
  versionInfo: undefined | VersionInfo;
}

async function handle(req: IncomingMessage, res: ServerResponse, { deadLockMs, lockWaitMs, refreshWaitMs, versionInfo }: ApiOptions): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const store = new Store(dataDir());
  const timeZone = validTimeZone(url.searchParams.get('tz'));

  if (req.method === 'GET' && url.pathname === '/summary') {
    // Opening the dashboard imports new transcripts; the endpoint keeps its throttle.
    // A failed run is recorded in the status, which the summary shows.
    // `collect=0` answers from the stored data at once: the dashboard's first paint.
    const collected = url.searchParams.get('collect') !== '0';
    if (collected)
      await collectOnSchedule({ claudeDir: claudeDir(), dataDir: store.dir }).catch(() => {});
    return send(res, 200, await summary(store, timeZone, collected));
  }
  if (req.method === 'GET' && url.pathname === '/range') {
    // Stored data only: the collector runs with `/summary`, which the dashboard reloads every few minutes.
    return send(res, 200, await ranged(store, timeZone, url.searchParams));
  }
  if (req.method === 'GET' && url.pathname === '/conversation')
    return send(res, 200, await conversation(store, url.searchParams));
  if (req.method === 'GET' && url.pathname === '/search')
    return send(res, 200, await search(store, url.searchParams));
  if (req.method === 'GET' && url.pathname === '/achievements')
    return send(res, 200, await achievements(store, url.searchParams, timeZone));
  if (req.method === 'GET' && url.pathname === '/version' && versionInfo) {
    // A newer version is reported only while the check is on: turning it off hides the notice at once.
    const { updateCheck } = await store.loadSettings();
    return send(res, 200, { install: versionInfo.install, latest: updateCheck ? versionInfo.checker?.newer() : undefined, version: versionInfo.version });
  }
  if (req.method === 'POST' && url.pathname === '/update-check') {
    await readBody(req);
    // The user's own request, but the setting still decides whether this server may ask npm.
    const { updateCheck } = await store.loadSettings();
    if (!updateCheck || !versionInfo?.checker)
      throw new HttpError(409, 'The update check is off here');
    if (!await versionInfo.checker.checkNow())
      throw new HttpError(502, 'npm did not answer');
    return send(res, 200, { install: versionInfo.install, latest: versionInfo.checker.newer(), version: versionInfo.version });
  }
  if (req.method === 'POST' && url.pathname === '/update') {
    await readBody(req);
    // The version comes from the check, never from the request: nothing the page sends reaches npm.
    const latest = (await store.loadSettings()).updateCheck ? versionInfo?.checker?.newer() : undefined;
    if (versionInfo?.install !== 'npm' || !versionInfo.updater || !latest)
      throw new HttpError(409, 'There is no update to install here');
    try {
      await versionInfo.updater.update(latest);
    }
    catch (error) {
      if (error instanceof UpdateError)
        throw new HttpError(error.kind === 'busy' ? 409 : 502, error.message);
      throw error;
    }
    // The page waits for this version to answer: the check may have found a newer one since it opened.
    return send(res, 202, { version: latest });
  }
  if (req.method === 'GET' && url.pathname === '/widget') {
    // Stored data only: a collector run can outlast the widget's timeout (the Docker bind
    // mount lists transcripts slowly), and `collectWhileOpen` runs one every minute anyway.
    return send(res, 200, widgetView(await summary(store, timeZone), Date.now()));
  }
  if (req.method === 'POST' && url.pathname === '/hook') {
    // The Claude Code hook: a throttled run, so the host never runs the working copy's collector.
    // A failed run is recorded in the status; the hook has nothing to show it in.
    await readBody(req);
    await collectOnSchedule({ claudeDir: claudeDir(), dataDir: store.dir }).catch(() => {});
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method === 'POST' && url.pathname === '/collect') {
    await readBody(req);
    // The run waited for may have just called the endpoint; Refresh still calls it, so the numbers are current.
    const lockWait = { deadAfterMs: deadLockMs, timeoutMs: refreshWaitMs };
    const result = await collectOnSchedule({ claudeDir: claudeDir(), dataDir: store.dir, force: true, lockWait });
    if (result.skipped)
      throw new HttpError(409, 'A collector run is still in progress; try again in a minute');
    return send(res, 200, await summary(store, timeZone, true));
  }
  if (req.method === 'POST' && url.pathname === '/settings') {
    const body = await readBody(req);
    await underLock(store, lockWaitMs, async () => store.saveSettings(parseSettingsUpdate(body, await store.loadSettings())));
    // Turning the check on asks npm now unless it asked in the last day; the answer comes with a later reload.
    void versionInfo?.checker?.check();
    return send(res, 200, await summary(store, timeZone));
  }
  if (req.method === 'POST' && url.pathname === '/readings') {
    const snapshot = parseManualReading(await readBody(req), Date.now());
    await underLock(store, lockWaitMs, () => store.appendSnapshot(snapshot));
    return send(res, 200, await summary(store, timeZone));
  }
  if (req.method === 'POST' && url.pathname === '/readings/delete') {
    const { ts } = await readBody(req) as { ts?: unknown } | null ?? {};
    if (!isIso(ts))
      throw new HttpError(400, 'ts must be the time of a manual reading');
    let deleted = false;
    await underLock(store, lockWaitMs, async () => {
      deleted = await store.deleteManualSnapshot(ts);
    });
    if (!deleted)
      throw new HttpError(404, 'No manual reading at that time');
    return send(res, 200, await summary(store, timeZone));
  }
  throw new HttpError(404, 'Not found');
}

/** Connect-style handler for the `/api` routes (paths relative to the mount point). */
export function createApiMiddleware({ deadLockMs = DEAD_LOCK_MS, lockWaitMs = LOCK_WAIT_MS, refreshWaitMs = REFRESH_WAIT_MS, versionInfo }: Partial<ApiOptions> = {}) {
  const options = { deadLockMs, lockWaitMs, refreshWaitMs, versionInfo };
  return (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res, options).catch((error: unknown) => onError(res, error));
  };
}

export function onError(res: ServerResponse, error: unknown) {
  if (error instanceof HttpError) {
    send(res, error.status, { error: error.message });
  }
  else {
    // Collector errors are file-system errors: they never contain the token.
    console.error('[usage-api]', error instanceof Error ? error.message : error);
    send(res, 500, { error: 'Internal error (see the server console)' });
  }
}

/**
 * Runs the collector on a timer while the server is up, so readings continue with
 * no tab or widget open. Each run is throttled and skipped while another holds the lock.
 */
export function collectWhileOpen(httpServer: Server | null) {
  if (!httpServer)
    return;
  const timer = setInterval(() => void collectOnSchedule({ claudeDir: claudeDir(), dataDir: dataDir() }).catch(() => {}), COLLECT_EVERY_MS);
  timer.unref();
  httpServer.once('close', () => clearInterval(timer));
}

/** Serves `/api/*` from the collector's data dir, in `vite dev` and `vite preview`. */
export function apiPlugin(version: string): Plugin {
  const middleware = createApiMiddleware({ versionInfo: { install: 'clone', version } });
  return {
    name: 'usage-api',
    configurePreviewServer(server) {
      server.middlewares.use('/api', middleware);
      collectWhileOpen(server.httpServer as Server);
    },
    configureServer(server) {
      server.middlewares.use('/api', middleware);
      collectWhileOpen(server.httpServer as Server | null);
    },
  };
}
