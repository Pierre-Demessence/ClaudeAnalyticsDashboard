import { useCallback, useState } from 'react';

import type { RangedSummary } from '@/core/ranged';
import type { UsageQueryName } from '@/core/usageQueries';
import type { Dimension, UsageQueryRow } from '@/core/usageQuery';
import type { Summary } from '@/dashboard/api';

import { USAGE_QUERIES } from '@/core/usageQueries';

const STORAGE_KEY = 'cca-anonymize';

/** Hands out `<prefix> 1`, `<prefix> 2`… by first appearance, the same one for the same value. */
function labeler(prefix: string) {
  const labels = new Map<string, string>();
  return (value: string) => {
    let label = labels.get(value);
    if (label === undefined) {
      label = `${prefix} ${labels.size + 1}`;
      labels.set(value, label);
    }
    return label;
  };
}

/** What the masking reads of the named queries: the dimension whose names a row carries, and whether the filter leaves it whole. */
type MaskedQueries = Record<string, { query: { by?: Dimension; measures?: readonly string[] }; unfiltered?: boolean }>;

/** The masking of each kind of section, sharing one set of labels so the same project reads the same everywhere. */
function masker(queries: MaskedQueries = USAGE_QUERIES) {
  const project = labeler('Project');
  const conversation = labeler('Conversation');
  const branch = labeler('branch');
  // A project is identified by its directory; its name and path both become its label.
  const mask = <T extends { name: string; path: string }>(item: T): T => {
    const label = project(item.path);
    return { ...item, name: label, path: label };
  };
  const maskAll = <T extends { name: string; path: string }>(items: T[]): T[] => items.map(mask);
  // A row's names are those of its query's dimension; a row without a name stays without one.
  const maskRow = (by: Dimension | undefined, row: UsageQueryRow): UsageQueryRow => {
    const masked = { ...row };
    if (by === 'project') {
      const id = row.path ?? row.name;
      if (id !== undefined) {
        const label = project(id);
        if (row.name !== undefined)
          masked.name = label;
        if (row.path !== undefined)
          masked.path = label;
      }
    }
    else if (by === 'branch' || by === 'conversation') {
      const id = row.projectPath ?? row.projectName;
      if (id !== undefined) {
        const label = project(id);
        if (row.projectName !== undefined)
          masked.projectName = label;
        if (row.projectPath !== undefined)
          masked.projectPath = label;
      }
      if (row.name !== undefined)
        masked.name = by === 'branch' ? branch(row.name) : conversation(row.key ?? row.name);
    }
    return masked;
  };

  return {
    activity: (activity: RangedSummary['activity']): RangedSummary['activity'] => ({
      ...activity,
      messageCost: { ...activity.messageCost, outliers: maskAll(activity.messageCost.outliers) },
    }),
    breakdown: (breakdown: RangedSummary['breakdown']): RangedSummary['breakdown'] => ({
      ...breakdown,
      projects: breakdown.projects.map(p => ({ ...mask(p), branches: p.branches.map(b => ({ ...b, branch: branch(b.branch) })) })),
      conversations: breakdown.conversations.map(c => ({
        ...mask(c),
        branch: c.branch === undefined ? undefined : branch(c.branch),
        title: c.title === undefined ? undefined : conversation(c.sessionId),
      })),
    }),
    sessions: (sessions: RangedSummary['sessions']): RangedSummary['sessions'] => ({
      ...sessions,
      windows: sessions.windows.map(w => ({ ...w, projects: maskAll(w.projects) })),
    }),
    usage: (usage: RangedSummary['usage']): RangedSummary['usage'] => {
      const masked: RangedSummary['usage'] = {};
      const entries = Object.entries(usage) as [UsageQueryName, UsageQueryRow[]][];
      // Labels go by first appearance: the answers no filter narrows hand theirs out first, so that picking a value
      // keeps them.
      for (const [name, rows] of entries) {
        if (queries[name]?.unfiltered)
          rows.forEach(row => maskRow(queries[name]!.query.by, row));
      }
      for (const [name, rows] of entries) {
        // A name this client does not know (a newer server) has an unknown dimension: dropped rather than shown unmasked.
        const named = queries[name] as MaskedQueries[string] | undefined;
        if (named === undefined)
          continue;
        masked[name] = rows.map(row => maskRow(named.query.by, row));
      }
      return masked;
    },
    weekHistory: (weekHistory: Summary['weekHistory']): Summary['weekHistory'] => ({
      ...weekHistory,
      weeks: weekHistory.weeks.map(w => ({ ...w, projects: maskAll(w.projects) })),
    }),
  };
}

/**
 * A copy of `summary` without project names, directories, branches or
 * conversation titles. The same project reads the same in every view. Display
 * only: the API and the data dir keep the real values.
 */
export function anonymizeSummary(summary: Summary): Summary {
  const masks = masker();
  return {
    ...summary,
    // Node file errors quote absolute paths (user name, project folders).
    status: { ...summary.status, lastError: undefined },
    weekHistory: masks.weekHistory(summary.weekHistory),
  };
}

/**
 * The same masking for the views of a range. Labels are handed out by first
 * appearance within what is masked, so a project can read differently here and
 * in the summary's own views.
 */
export function anonymizeRanged(ranged: RangedSummary, queries?: MaskedQueries): RangedSummary {
  const masks = masker(queries);
  return {
    ...ranged,
    activity: masks.activity(ranged.activity),
    breakdown: masks.breakdown(ranged.breakdown),
    sessions: masks.sessions(ranged.sessions),
    usage: masks.usage(ranged.usage),
    weekHistory: masks.weekHistory(ranged.weekHistory),
  };
}

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  }
  catch {
    return false;
  }
}

/** Whether the dashboard hides names, and a toggle; the choice survives a reload. */
export function useAnonymize(): { anonymous: boolean; toggle: () => void } {
  const [anonymous, setAnonymous] = useState(readStored);
  const toggle = useCallback(() => {
    const next = !anonymous;
    try {
      if (next)
        localStorage.setItem(STORAGE_KEY, 'on');
      else
        localStorage.removeItem(STORAGE_KEY);
    }
    catch {}
    setAnonymous(next);
  }, [anonymous]);
  return { anonymous, toggle };
}
