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
  console.log(formatDemandReport(runDemandBacktest({ ...input, events: [...events.values()], subscriptionStart })));
}
else if (process.argv.includes('--ratios')) {
  console.log(formatRatioReport(scoreRatios(runRatioBacktest(input))));
}
else {
  const report = runBacktest(input);
  console.log(formatReport(report));

  // The flat pace is the baseline the scheduled forecast must beat, scored on the instants the schedule was used.
  const flat = runBacktest({ ...input, summarize: summary => buildSummary({ ...summary, flatForecast: true }) });
  const paired = sameInstants(report.samples, flat.samples, 'scheduled');
  if (paired.length > 0) {
    console.log('\nFlat pace at the same instants as the scheduled forecasts:');
    console.log(formatReport({ leftOut: flat.leftOut, scores: scoreSamples(paired, { fiveHour: input.limitThreshold, weekly: input.weekLimitThreshold }) }));
  }
}
