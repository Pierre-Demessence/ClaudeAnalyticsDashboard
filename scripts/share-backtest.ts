/**
 * `npm run backtest:shared [-- --ratios | --demand] [--weeks n|all] [--now iso|end] [--step-hours n] [--steps]`: runs the
 * backtest on each person of the collection (`share-data/`), in their own time zone, over their
 * whole history (from their first message or reading to their last, unless `--weeks` or `--now`
 * says otherwise; `--demand` keeps its own last 12 weeks, counted back from their last), then pools the scores so that each person counts the same. Read-only on every folder.
 */
import type { ChildProcess } from 'node:child_process';

import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import type { BacktestReport, DemandReport, RatioScore } from '../src/core/backtest.ts';
import type { Person } from './share-import.ts';

import { formatDemandReport, formatRatioReport, formatReport } from '../src/core/backtest.ts';
import { poolRatioScores, poolScores } from '../src/core/backtestPool.ts';
import { listPeople, SHARED_DIR } from './share-import.ts';

type Scored = Pick<BacktestReport, 'leftOut' | 'scores'>;

/** What `backtest/cli.ts --json` prints, by mode. */
export interface BacktestOutput {
  demand?: DemandReport;
  flat?: Scored;
  forecast?: Scored;
  ratios?: RatioScore[];
  /** The person's first and last message or reading, in ms. */
  span?: { end: number; start: number };
}

export interface PersonResult {
  name: string;
  output: BacktestOutput;
  timeZone: string;
}

function poolScored(list: readonly Scored[]): Scored {
  return {
    scores: poolScores(list.map(s => s.scores)),
    leftOut: {
      fiveHour: list.reduce((sum, s) => sum + s.leftOut.fiveHour, 0),
      weekly: list.reduce((sum, s) => sum + s.leftOut.weekly, 0),
    },
  };
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The backtest's arguments for one person: by default from their first message to their last, so
 * an old export keeps counting in full whenever the run happens.
 */
export function personArgs(args: readonly string[]): string[] {
  return [
    ...args,
    ...args.includes('--now') ? [] : ['--now', 'end'],
    ...args.includes('--weeks') ? [] : ['--weeks', 'all'],
  ];
}

function heading(text: string): string {
  return `\n== ${text} ==\n`;
}

/** Each person's report, then the pooled one; the demand check is per person only. */
export function formatShared(results: readonly PersonResult[]): string {
  const parts: string[] = [];
  for (const { name, output, timeZone } of results) {
    const dates = output.span ? `, ${day(output.span.start)} to ${day(output.span.end)}` : '';
    parts.push(heading(`${name} (${timeZone}${dates})`));
    if (output.demand)
      parts.push(formatDemandReport(output.demand));
    if (output.ratios)
      parts.push(formatRatioReport(output.ratios));
    if (output.forecast)
      parts.push(formatReport(output.forecast));
    if (output.flat)
      parts.push('\nFlat pace at the same instants as the scheduled forecasts:', formatReport(output.flat));
  }

  const pooledTitle = `Pooled over ${results.length} ${results.length === 1 ? 'person' : 'people'}, each counting the same (errors and rates: mean of each person's; counts: sums; a row covers those who have it)`;
  const forecasts = results.flatMap(r => r.output.forecast ?? []);
  const flats = results.flatMap(r => r.output.flat ?? []);
  const ratios = results.flatMap(r => r.output.ratios ?? []);
  if (forecasts.length > 0) {
    parts.push(heading(pooledTitle), formatReport(poolScored(forecasts)));
    if (flats.length > 0)
      parts.push(`\nFlat pace at the same instants as the scheduled forecasts${flats.length < forecasts.length ? ` (only ${flats.length} of the ${forecasts.length} people have one: not like for like)` : ''}:`, formatReport(poolScored(flats)));
  }
  if (ratios.length > 0)
    parts.push(heading(pooledTitle), formatRatioReport(poolRatioScores(results.flatMap(r => r.output.ratios ? [r.output.ratios] : []))));
  if (results.some(r => r.output.demand))
    parts.push(heading('Pooled'), 'The demand check is not pooled: read each person\'s report.');
  return parts.join('\n');
}

const CLI = join(import.meta.dirname, '..', 'src', 'collector', 'backtest', 'cli.ts');

/** The backtests still running: one failing stops the others, which would otherwise run on unseen. */
const running = new Set<ChildProcess>();

/** One person's backtest in a child process: the time zone is process-wide, so each needs its own. */
function runPerson(person: Person, args: readonly string[]): Promise<PersonResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--json', ...personArgs(args)], { env: { ...process.env, CCA_DATA_DIR: person.dir, TZ: person.timeZone } });
    running.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => stdout += chunk);
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => stderr += chunk);
    child.on('error', (error) => {
      running.delete(child);
      reject(error);
    });
    child.on('close', (code) => {
      running.delete(child);
      if (code !== 0)
        reject(new Error(`The backtest of ${person.name} failed (${code}):\n${stderr}`));
      else
        resolve({ name: person.name, output: JSON.parse(stdout) as BacktestOutput, timeZone: person.timeZone });
    });
  });
}

async function main(): Promise<void> {
  const { people, skipped } = await listPeople(SHARED_DIR);
  for (const name of skipped)
    console.error(`Skipped ${name}: its share.json is unreadable. Import that person's file again.`);
  if (people.length === 0)
    throw new Error(`No one in ${SHARED_DIR} yet: add a file with npm run share:import -- <file> <name>.`);
  // Side by side, one core each, leaving one for the rest of the machine.
  const slots = Math.max(1, Math.min(people.length, availableParallelism() - 1));
  console.error(`Scoring ${people.length} ${people.length === 1 ? 'person' : 'people'}, ${slots} at a time...`);
  const results: PersonResult[] = Array.from({ length: people.length });
  let next = 0;
  try {
    await Promise.all(Array.from({ length: slots }, async () => {
      while (next < people.length) {
        const index = next++;
        const person = people[index]!;
        const started = Date.now();
        results[index] = await runPerson(person, process.argv.slice(2));
        console.error(`  ${person.name} done in ${Math.round((Date.now() - started) / 1000)} s`);
      }
    }));
  }
  catch (error) {
    next = people.length;
    for (const child of running)
      child.kill();
    throw error;
  }
  console.log(formatShared(results));
}

if (import.meta.main) {
  try {
    await main();
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
