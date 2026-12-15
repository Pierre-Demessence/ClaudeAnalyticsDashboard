import process from 'node:process';

import { formatDemandReport, formatRatioReport, formatReport, runBacktest, runDemandBacktest, runRatioBacktest, sameInstants, scoreRatios, scoreSamples } from '../../core/backtest.ts';
import { buildSummary } from '../../core/summary.ts';
import { dataDir, Store } from '../store.ts';

function numberArg(name: string): number | undefined {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? Number.NaN : Number(process.argv[index + 1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

// Read-only: the lock is for writers, and every file is replaced atomically.
const store = new Store(dataDir());
const [records, snapshots, settings, events, status] = await Promise.all([store.loadRecords(), store.loadSnapshots(), store.loadSettings(), store.loadEvents(), store.loadStatus()]);
const stepHours = numberArg('--step-hours');
// For `npm run backtest:shared`, which pools several people's scores: the scores without their samples.
const json = process.argv.includes('--json');

const input = {
  limitThreshold: settings.limitThreshold,
  now: Date.now(),
  planHistory: settings.planHistory,
  records: [...records.values()],
  snapshots,
  stepMs: stepHours && stepHours * 3_600_000,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  weekLimitThreshold: settings.weekLimitThreshold,
  weeks: numberArg('--weeks'),
};
if (process.argv.includes('--demand')) {
  const subscriptionStart = status.subscriptionStartedAt ? Date.parse(status.subscriptionStartedAt) : undefined;
  const report = runDemandBacktest({ ...input, events: [...events.values()], subscriptionStart });
  console.log(json ? JSON.stringify({ demand: report }) : formatDemandReport(report));
}
else if (process.argv.includes('--ratios')) {
  const scores = scoreRatios(runRatioBacktest(input));
  console.log(json ? JSON.stringify({ ratios: scores }) : formatRatioReport(scores));
}
else {
  const report = runBacktest(input);

  // The flat pace is the baseline the scheduled forecast must beat, scored on the instants the schedule was used.
  const flat = runBacktest({ ...input, summarize: summary => buildSummary({ ...summary, flatForecast: true }) });
  const paired = sameInstants(report.samples, flat.samples, 'scheduled');
  const flatScores = paired.length > 0 ? scoreSamples(paired, { fiveHour: input.limitThreshold, weekly: input.weekLimitThreshold }) : undefined;
  if (json) {
    console.log(JSON.stringify({ flat: flatScores && { leftOut: flat.leftOut, scores: flatScores }, forecast: { leftOut: report.leftOut, scores: report.scores } }));
  }
  else {
    console.log(formatReport(report));
    if (flatScores) {
      console.log('\nFlat pace at the same instants as the scheduled forecasts:');
      console.log(formatReport({ leftOut: flat.leftOut, scores: flatScores }));
    }
  }
}
