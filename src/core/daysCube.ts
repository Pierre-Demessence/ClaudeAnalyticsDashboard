/**
 * A table of every stored call, summed per local day, project, branch and model, kept with the record index. What
 * reads the whole history (the calendar, the streaks) reads it under any filter without a pass over the records.
 */
import type { Derived, RecordIndex } from './recordIndex.ts';
import type { UsageFilter, UsageQueryRow } from './usageQuery.ts';

import { dayKey } from './aggregate.ts';
import { sessionProjects } from './breakdown.ts';
import { costParts } from './pricing.ts';
import { branchKey, projectKey } from './usageQuery.ts';

/** The measures the table holds. */
export type DayMeasure = 'cacheRead' | 'cacheWrite' | 'calls' | 'cost' | 'costCacheRead' | 'costCacheWrite' | 'costInput' | 'costOutput' | 'input' | 'output';

/** The calls of one local day under one project, branch and model. */
export interface DayCell extends Record<DayMeasure, number> {
  branchKey: string;
  day: string;
  model: string;
  projectKey: string;
}

/** The cells of every record, oldest day first; with `previous`, only the days from the first change on are redone. */
function buildCells(index: RecordIndex, timeZone: string, previous?: Derived<readonly DayCell[]>): readonly DayCell[] {
  let cells: DayCell[] = [];
  let from = 0;
  if (previous) {
    if (previous.since === Infinity)
      return previous.value;
    const cut = dayKey(previous.since, timeZone);
    cells = previous.value.filter(cell => cell.day < cut);
    from = index.lowerBound(previous.since);
    while (from > 0 && dayKey(index.times[from - 1]!, timeZone) >= cut)
      from--;
  }

  const projectFor = sessionProjects(index);
  const ofDay = new Map<string, DayCell>();
  let openDay: string | undefined;
  for (let i = from; i < index.records.length; i++) {
    const record = index.records[i]!;
    const day = dayKey(index.times[i]!, timeZone);
    if (day !== openDay) {
      openDay = day;
      ofDay.clear();
    }
    const { path } = projectFor(record);
    const project = projectKey(path);
    const branch = record.gitBranch ? branchKey(path, record.gitBranch) : '';
    const id = `${project}\u0000${branch}\u0000${record.model}`;
    let cell = ofDay.get(id);
    if (!cell) {
      cell = { branchKey: branch, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0, costCacheRead: 0, costCacheWrite: 0, costInput: 0, costOutput: 0, day, input: 0, model: record.model, output: 0, projectKey: project };
      ofDay.set(id, cell);
      cells.push(cell);
    }
    cell.calls++;
    cell.input += record.input;
    cell.output += record.output;
    cell.cacheRead += record.cacheRead;
    cell.cacheWrite += record.cacheWrite5m + record.cacheWrite1h;
    cell.cost += index.costs[i]!;
    const parts = costParts(record);
    if (parts) {
      cell.costInput += parts.input;
      cell.costOutput += parts.output;
      cell.costCacheRead += parts.cacheRead;
      cell.costCacheWrite += parts.cacheWrite5m + parts.cacheWrite1h;
    }
  }
  return cells;
}

/** The index's table for a time zone, built on its first use. */
export function daysCube(index: RecordIndex, timeZone: string): readonly DayCell[] {
  return index.derived<readonly DayCell[]>(`days ${timeZone}`, previous => buildCells(index, timeZone, previous));
}

/** One row per day with a matching call, oldest first, over every stored day. */
export function runDaysQuery(cells: readonly DayCell[], measures: readonly DayMeasure[], filter?: UsageFilter): UsageQueryRow[] {
  const models = filter?.models?.length ? new Set(filter.models) : undefined;
  const projects = filter?.projects?.length ? new Set(filter.projects) : undefined;
  const branches = filter?.branches?.length ? new Set(filter.branches) : undefined;
  const rows = new Map<string, UsageQueryRow>();
  for (const cell of cells) {
    if ((models && !models.has(cell.model)) || (projects && !projects.has(cell.projectKey)) || (branches && !branches.has(cell.branchKey)))
      continue;
    let row = rows.get(cell.day);
    if (!row) {
      row = { bucket: cell.day };
      for (const measure of measures)
        row[measure] = 0;
      rows.set(cell.day, row);
    }
    for (const measure of measures)
      row[measure]! += cell[measure];
  }
  return [...rows.values()];
}
