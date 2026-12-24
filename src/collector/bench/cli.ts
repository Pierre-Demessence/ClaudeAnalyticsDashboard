import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import type { SummaryInput } from '../../core/summary.ts';
import type { UsageRecord } from '../../core/types.ts';
import type { UsageView } from '../../core/usageQueries.ts';
import type { UsageFilter } from '../../core/usageQuery.ts';
import type { Mode } from './modes.ts';

import { buildAchievements } from '../../core/achievements.ts';
import { dayKey } from '../../core/aggregate.ts';
import { buildConversation } from '../../core/conversation.ts';
import { buildRanged } from '../../core/ranged.ts';
import { indexOf } from '../../core/recordIndex.ts';
import { buildSearch } from '../../core/search.ts';
import { buildSummary, prepareSummary } from '../../core/summary.ts';
import { widgetView } from '../../core/widget.ts';
import { yearRange } from '../../core/year.ts';
import { dataDir, Store } from '../store.ts';
import { afterWrite, copyRecords, differingBuilds, MODES } from './modes.ts';

const RUNS = 5;
const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;
// `--expose-gc` without a flag on the command line, so the bench keeps Node's default heap.
setFlagsFromString('--expose-gc');
let collect: () => void;
try {
  collect = runInNewContext('gc') as () => void;
}
catch {
  console.error('The bench needs `gc`, which `--expose-gc` should give: this Node ignored it at runtime. Run it with `node --expose-gc`.');
  process.exit(1);
}
/** The range the history tabs open on. */
const RANGE_DAYS = 28;

function stringArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/**
 * Times `build` over `RUNS` runs in `mode`; the result is the last run's. Each run makes its
 * input before its timer starts and drops it before the next: `new data` copies every
 * record, after an untimed build of no records that empties what a build keeps, as a server
 * start finds it (the previous run's copies and index would add heap and GC work to the
 * timed build); `after a write` replaces the newest month's, after an untimed build of
 * `stored` that sets what a build keeps, and `kept` builds `stored` again. A full collection
 * runs before each timer: whether a major collection falls inside a 1 s build otherwise
 * decides the median (about 300 ms apart) and not the build.
 */
function time(mode: Mode, stored: UsageRecord[], build: (records: UsageRecord[]) => unknown): { ms: number; result: unknown } {
  const times: number[] = [];
  let result: unknown;
  for (let i = 0; i < RUNS; i++) {
    if (mode === 'new data')
      build([]);
    else
      build(stored);
    let records: UsageRecord[] | undefined = mode === 'new data' ? copyRecords(stored) : mode === 'kept' ? stored : afterWrite(stored);
    collect();
    const start = performance.now();
    result = build(records);
    times.push(performance.now() - start);
    records = undefined;
  }
  return { ms: median(times), result };
}

/**
 * Prepends copies of the stored messages shifted back by whole multiples of their
 * span (keys suffixed), until `months` months of older history are added.
 */
function withExtraMonths(records: UsageRecord[], months: number): UsageRecord[] {
  const times = records.map(record => Date.parse(record.ts));
  // Loops, not Math.min(...): spreading a year of records overflows the call stack.
  let first = Infinity;
  let last = -Infinity;
  for (const ms of times) {
    first = Math.min(first, ms);
    last = Math.max(last, ms);
  }
  const span = last - first + 1;
  const copies = Math.ceil(months * MONTH_MS / span);
  const extra: UsageRecord[] = [];
  // Oldest copy first, each in the stored order, so the result stays chronological like the stored data.
  for (let copy = copies; copy >= 1; copy--) {
    const shift = copy * span;
    for (const [i, record] of records.entries()) {
      if (times[i]! - shift < first - months * MONTH_MS)
        continue;
      // A copy is other conversations, not more messages of the stored ones.
      extra.push({
        ...record,
        key: `${record.key}#${copy}`,
        ts: new Date(times[i]! - shift).toISOString(),
        ...record.agentId && { agentId: `${record.agentId}#${copy}` },
        ...record.sessionId && { sessionId: `${record.sessionId}#${copy}` },
      });
    }
  }
  return [...extra, ...records];
}

// Read-only, like the backtest: the lock is for writers, and every file is replaced atomically.
const store = new Store(dataDir());
const loadStart = performance.now();
const [stored, events, snapshots, settings, status, titles] = await Promise.all([
  store.loadRecords(),
  store.loadEvents(),
  store.loadSnapshots(),
  store.loadSettings(),
  store.loadStatus(),
  store.loadSessions(),
]);
const loadMs = performance.now() - loadStart;

const extraMonths = Number(stringArg('--extra-months') ?? 0);
const now = stringArg('--now') ? Date.parse(stringArg('--now')!) : Date.now();
const timeZone = stringArg('--tz') ?? 'UTC';
function validZone(zone: string) {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
  }
  catch {
    return false;
  }
}
if (Number.isNaN(now) || !Number.isFinite(extraMonths) || extraMonths < 0 || !validZone(timeZone)) {
  console.error('Usage: npm run bench -- [--now <iso>] [--tz <zone>] [--extra-months <n>] [--out <file>]');
  process.exit(1);
}
const records = extraMonths > 0 ? withExtraMonths([...stored.values()], extraMonths) : [...stored.values()];

const input: SummaryInput = {
  endpointEnabled: settings.endpointEnabled,
  events: [...events.values()],
  limitThreshold: settings.limitThreshold,
  now,
  planHistory: settings.planHistory,
  records,
  snapshots,
  subscriptionStart: status.subscriptionStartedAt ? Date.parse(status.subscriptionStartedAt) : undefined,
  throttleMinutes: settings.throttleMinutes,
  timeZone,
  titles,
  weekLimitThreshold: settings.weekLimitThreshold,
};

const range = { from: now - RANGE_DAYS * DAY_MS, to: now };
const previous = { from: range.from - RANGE_DAYS * DAY_MS, to: range.from };

/** The range's costliest project and that project's costliest model, as the filter a view picking them sends. */
function costliestFilter(): UsageFilter {
  // A row per project and model.
  const rows = buildRanged(input, range, undefined, { view: 'tokens' }).usage.byProject!;
  const costs = new Map<string, number>();
  for (const row of rows)
    costs.set(row.key!, (costs.get(row.key!) ?? 0) + (row.cost ?? 0));
  const [project] = [...costs].toSorted(([, a], [, b]) => b - a);
  if (!project)
    return {};
  const [model] = rows.filter(row => row.key === project[0]).toSorted((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
  return { models: model ? [model.splitKey!] : [], projects: [project[0]] };
}
const filter = costliestFilter();

/** A view's range as the dashboard asks it: its usage queries and the period they compare with. */
const viewBuild = (view: UsageView, filtered?: UsageFilter, page?: string) => (rows: UsageRecord[]) => buildRanged({ ...input, records: rows }, range, filtered, { page, previous, view });

/** The current year, which the year in review opens on, and the period Tokens compares it with over the same dates. */
const year = yearRange(Number(dayKey(input.now, input.timeZone).slice(0, 4)), input);
const yearBefore = { from: year.from - (year.to - year.from), to: year.from };

/** The project page timed: that of the costliest project, whose own filters are its models and branches. */
const page = filter.projects?.[0];

/** The session with the most calls and their number: the largest conversation page. */
function longestConversation(): [id: string, calls: number] {
  const calls = new Map<string, number>();
  for (const { sessionId } of records) {
    if (sessionId)
      calls.set(sessionId, (calls.get(sessionId) ?? 0) + 1);
  }
  let longest: [string, number] = ['', 0];
  for (const entry of calls) {
    if (entry[1] > longest[1])
      longest = entry;
  }
  return longest;
}
const [longest, longestCalls] = longestConversation();

const builds: Record<string, (records: UsageRecord[]) => unknown> = {
  // The widget route builds a whole summary before reading its two rows.
  'summary': rows => buildSummary({ ...input, records: rows }),
  'widget': rows => widgetView(buildSummary({ ...input, records: rows }), now),
  // Each view's range, then `range`: that of a tab that reads no usage query (Weeks).
  [`activity ${RANGE_DAYS}d`]: viewBuild('activity'),
  [`activity ${RANGE_DAYS}d filtered`]: viewBuild('activity', filter),
  [`conversations ${RANGE_DAYS}d`]: viewBuild('conversations'),
  [`conversations ${RANGE_DAYS}d filtered`]: viewBuild('conversations', filter),
  [`insights ${RANGE_DAYS}d`]: viewBuild('insights'),
  [`insights ${RANGE_DAYS}d filtered`]: viewBuild('insights', filter),
  [`project ${RANGE_DAYS}d`]: viewBuild('project', undefined, page),
  [`project ${RANGE_DAYS}d filtered`]: viewBuild('project', { models: filter.models }, page),
  [`projects ${RANGE_DAYS}d`]: viewBuild('projects'),
  [`projects ${RANGE_DAYS}d filtered`]: viewBuild('projects', filter),
  // The share image and the year in review, each held against Tokens over the same dates. Neither compares periods.
  [`share ${RANGE_DAYS}d`]: rows => buildRanged({ ...input, records: rows }, range, undefined, { view: 'share' }),
  'year': rows => buildRanged({ ...input, records: rows }, year, undefined, { view: 'year' }),
  'tokens year': rows => buildRanged({ ...input, records: rows }, year, undefined, { previous: yearBefore, view: 'tokens' }),
  [`tokens ${RANGE_DAYS}d`]: viewBuild('tokens'),
  [`tokens ${RANGE_DAYS}d filtered`]: viewBuild('tokens', filter),
  [`tools ${RANGE_DAYS}d`]: viewBuild('tools'),
  [`tools ${RANGE_DAYS}d filtered`]: viewBuild('tools', filter),
  [`range ${RANGE_DAYS}d`]: rows => buildRanged({ ...input, records: rows }, range),
  // As their routes build them, off the kept index.
  'longest conversation': rows => buildConversation(indexOf(rows), longest, input.events ?? [], titles[longest]?.title),
  'search': rows => buildSearch(indexOf(rows), titles),
  // Its route prepares a summary first, for the days the weekly limit took; held against Tokens over 28 days.
  'achievements': (rows) => {
    const prepared = prepareSummary({ ...input, records: rows });
    return buildAchievements(prepared.index, prepared.blockedDays(), input.timeZone);
  },
};
const timed: Record<string, Record<Mode, { ms: number; result: unknown }>> = {};
for (const [name, build] of Object.entries(builds)) {
  timed[name] = { 'after a write': time('after a write', records, build), 'kept': time('kept', records, build), 'new data': time('new data', records, build) };
}

console.log(`${records.length} messages${extraMonths > 0 ? ` (${stored.size} stored, ${extraMonths} months added)` : ''}, median of ${RUNS} runs`);
console.log(`The longest conversation has ${longestCalls} calls.`);
const nameWidth = Math.max(...Object.keys(builds).map(name => name.length));
console.log(`${'load'.padEnd(nameWidth)} ${loadMs.toFixed(0).padStart(6)} ms (once)`);
console.log(`${''.padEnd(nameWidth)}${MODES.map(mode => mode.padStart(15)).join('')}`);
for (const name of Object.keys(builds))
  console.log(`${name.padEnd(nameWidth)} ${MODES.map(mode => `${timed[name]![mode].ms.toFixed(0)} ms`.padStart(15)).join('')}`);

const differing = differingBuilds(Object.fromEntries(Object.entries(timed).map(([name, modes]) => [name, Object.fromEntries(MODES.map(mode => [mode, modes[mode].result])) as Record<Mode, unknown>])));
if (differing.length > 0) {
  console.error(`The results differ between modes for: ${differing.join(', ')}`);
  process.exit(1);
}

const out = stringArg('--out');
if (out) {
  const kept = (name: string) => timed[name]!.kept.result;
  writeFileSync(out, JSON.stringify(Object.fromEntries(Object.keys(builds).map(name => [name, kept(name)]))));
}
