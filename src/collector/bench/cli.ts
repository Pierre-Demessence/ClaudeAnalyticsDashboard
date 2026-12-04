import { writeFileSync } from 'node:fs';
import process from 'node:process';

import type { SummaryInput } from '../../core/summary.ts';
import type { UsageRecord } from '../../core/types.ts';

import { buildRanged } from '../../core/ranged.ts';
import { buildSummary } from '../../core/summary.ts';
import { widgetView } from '../../core/widget.ts';
import { dataDir, Store } from '../store.ts';

const RUNS = 5;
const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;
/** The range the history tabs open on. */
const RANGE_DAYS = 28;

function stringArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/** Times `run` over `RUNS` runs; the result is the last run's. */
function time<T>(run: () => T): { ms: number; result: T } {
  const times: number[] = [];
  let result!: T;
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    result = run();
    times.push(performance.now() - start);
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

const summary = time(() => buildSummary(input));
// The widget route builds a whole summary before reading its two rows.
const widget = time(() => widgetView(buildSummary(input), now));
const ranged = time(() => buildRanged(input, { from: now - RANGE_DAYS * DAY_MS, to: now }));

console.log(`${records.length} messages${extraMonths > 0 ? ` (${stored.size} stored, ${extraMonths} months added)` : ''}, median of ${RUNS} runs`);
console.log(`load        ${loadMs.toFixed(0).padStart(6)} ms (once)`);
console.log(`summary     ${summary.ms.toFixed(0).padStart(6)} ms`);
console.log(`widget      ${widget.ms.toFixed(0).padStart(6)} ms (summary + view)`);
console.log(`range ${RANGE_DAYS}d   ${ranged.ms.toFixed(0).padStart(6)} ms`);

const out = stringArg('--out');
if (out)
  writeFileSync(out, JSON.stringify({ ranged: ranged.result, summary: summary.result, widget: widget.result }));
