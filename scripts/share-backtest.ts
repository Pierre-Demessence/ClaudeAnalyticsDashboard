/**
 * `npm run backtest:shared [-- --ratios | --demand] [--weeks n] [--step-hours n]`: runs the
 * backtest on each person of the collection (`share-data/`), in their own time zone, then pools
 * the scores so that each person counts the same. Read-only on every folder.
 */
import { spawn } from 'node:child_process';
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

function heading(text: string): string {
  return `\n== ${text} ==\n`;
}

/** Each person's report, then the pooled one; the demand check is per person only. */
export function formatShared(results: readonly PersonResult[]): string {
  const parts: string[] = [];
  for (const { name, output, timeZone } of results) {
    parts.push(heading(`${name} (${timeZone})`));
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

/** One person's backtest in a child process: the time zone is process-wide, so each needs its own. */
function runPerson(person: Person, args: readonly string[]): Promise<PersonResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, '--json', ...args], { env: { ...process.env, CCA_DATA_DIR: person.dir, TZ: person.timeZone } });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => stdout += chunk);
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => stderr += chunk);
    child.on('error', reject);
    child.on('close', (code) => {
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
  // One at a time: each backtest already keeps a core busy for a while.
  const results: PersonResult[] = [];
  for (const person of people) {
    console.error(`Scoring ${person.name}...`);
    results.push(await runPerson(person, process.argv.slice(2)));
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
