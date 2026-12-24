/** The achievements: a figure per track over every stored call, the tier it reaches and the day it reached it. */
import type { BlockedDay } from './blockedDays.ts';
import type { RecordIndex } from './recordIndex.ts';

import { IDLE_GAP_MS } from './activeTime.ts';
import { localTimeOf } from './activity.ts';
import { sessionProjects } from './breakdown.ts';
import { HOUR_MS } from './calibration.ts';
import { hasQualityFields, userPrompt } from './quality.ts';
import { addDays } from './range.ts';
import { streakRuns } from './streaks.ts';
import { projectKey } from './usageQuery.ts';

export type TrackId = 'activeDays' | 'conversationHours' | 'conversations' | 'dayTokens' | 'linesAdded' | 'nights' | 'projects' | 'prompts' | 'streak' | 'tokens' | 'toolCalls';

/** A track's goals from bronze to diamond; its figure reaches a tier at its goal. */
export interface Track {
  id: TrackId;
  goals: readonly [number, number, number, number, number];
}

/** Every track, in the order shown. */
export const TRACKS: readonly Track[] = [
  { id: 'tokens', goals: [100e6, 1e9, 10e9, 100e9, 1000e9] },
  { id: 'dayTokens', goals: [10e6, 100e6, 500e6, 1e9, 5e9] },
  { id: 'streak', goals: [3, 7, 30, 100, 365] },
  { id: 'activeDays', goals: [7, 30, 100, 365, 1000] },
  { id: 'nights', goals: [1, 10, 50, 150, 365] },
  { id: 'conversations', goals: [10, 100, 1000, 5000, 20_000] },
  // In ms, like the figure.
  { id: 'conversationHours', goals: [HOUR_MS, 2 * HOUR_MS, 4 * HOUR_MS, 8 * HOUR_MS, 12 * HOUR_MS] },
  { id: 'prompts', goals: [100, 1000, 5000, 20_000, 100_000] },
  { id: 'projects', goals: [3, 10, 25, 50, 100] },
  { id: 'toolCalls', goals: [1000, 10_000, 100_000, 1e6, 10e6] },
  { id: 'linesAdded', goals: [1000, 10_000, 100_000, 1e6, 10e6] },
];

/** A call between midnight and this local hour makes its day a night. */
const NIGHT_END_HOUR = 5;

export interface Achievement {
  id: TrackId;
  /** The local day the figure reached the tier; absent without a tier. */
  since?: string;
  /** How many goals the figure has reached, 0 to 5. */
  tier: number;
  value: number;
}

/** The answer of `/api/achievements`. */
export interface Achievements {
  /** In the order of `TRACKS`; empty without any stored call. Prompts and lines are absent without a call that has them. */
  tracks: Achievement[];
}

/** What the calls alone decide: every track but the streak, and the days the streak is worked out from. */
interface Counted {
  days: readonly string[];
  tracks: ReadonlyMap<TrackId, Achievement>;
}

const goalsOf = new Map(TRACKS.map(({ id, goals }) => [id, goals]));

/** One pass over the calls in time order. */
function count(index: RecordIndex, timeZone: string): Counted {
  const tracks = new Map<TrackId, Achievement>();
  // A figure only grows along the pass, so the day it first reaches a goal dates the tier.
  const set = (id: TrackId, value: number, day: string) => {
    let track = tracks.get(id);
    if (!track) {
      track = { id, tier: 0, value };
      tracks.set(id, track);
    }
    track.value = value;
    const goals = goalsOf.get(id)!;
    while (track.tier < goals.length && value >= goals[track.tier]!) {
      track.tier++;
      track.since = day;
    }
  };

  const localTime = localTimeOf(timeZone);
  const projectFor = sessionProjects(index);
  const days: string[] = [];
  const sessions = new Map<string, { activeMs: number; last: number }>();
  const prompts = new Set<string>();
  const projects = new Set<string>();
  let dayTokens = 0;
  let tokens = 0;
  let longestDay = 0;
  let longestConversation = 0;
  let nights = 0;
  let lastNight: string | undefined;
  let linesAdded = 0;
  let toolCalls = 0;
  let covered = false;

  for (let i = 0; i < index.records.length; i++) {
    const record = index.records[i]!;
    const ms = index.times[i]!;
    const { day, hour } = localTime(ms);
    if (day !== days.at(-1)) {
      days.push(day);
      dayTokens = 0;
      set('activeDays', days.length, day);
    }
    if (hour < NIGHT_END_HOUR && day !== lastNight) {
      lastNight = day;
      nights++;
    }
    set('nights', nights, day);

    const spent = record.input + record.output + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;
    tokens += spent;
    dayTokens += spent;
    longestDay = Math.max(longestDay, dayTokens);
    set('tokens', tokens, day);
    set('dayTokens', longestDay, day);

    if (record.sessionId) {
      let session = sessions.get(record.sessionId);
      if (!session) {
        session = { activeMs: 0, last: ms };
        sessions.set(record.sessionId, session);
      }
      if (ms - session.last <= IDLE_GAP_MS)
        session.activeMs += ms - session.last;
      session.last = ms;
      longestConversation = Math.max(longestConversation, session.activeMs);
    }
    set('conversations', sessions.size, day);
    set('conversationHours', longestConversation, day);

    projects.add(projectKey(projectFor(record).path));
    set('projects', projects.size, day);

    for (const name in record.tools)
      toolCalls += record.tools[name]!;
    set('toolCalls', toolCalls, day);

    // A call read without the quality fields says nothing of its turn or its lines.
    if (hasQualityFields(record)) {
      covered = true;
      const prompt = userPrompt(record);
      if (prompt)
        prompts.add(prompt);
      linesAdded += record.linesAdded ?? 0;
    }
    if (covered) {
      set('prompts', prompts.size, day);
      set('linesAdded', linesAdded, day);
    }
  }

  return { days, tracks };
}

/** The longest streak, which counts the days the weekly limit took, as Activity's does. */
function streakTrack(days: readonly string[], blocked: readonly BlockedDay[]): Achievement {
  const goals = goalsOf.get('streak')!;
  const achievement: Achievement = { id: 'streak', tier: 0, value: 0 };
  for (const run of streakRuns(days, blocked)) {
    achievement.value = Math.max(achievement.value, run.days);
    // The first run to reach a goal dates its tier.
    while (achievement.tier < goals.length && run.days >= goals[achievement.tier]!) {
      achievement.since = addDays(run.from, goals[achievement.tier]! - 1);
      achievement.tier++;
    }
  }
  return achievement;
}

/**
 * Every track over the stored calls. The counts are kept with the index; the streak is redone each time,
 * since the blocked days come from readings and limit hits, which change without a new call.
 */
export function buildAchievements(index: RecordIndex, blocked: readonly BlockedDay[], timeZone: string): Achievements {
  if (index.records.length === 0)
    return { tracks: [] };
  const counted = index.derived<Counted>(`achievements ${timeZone}`, previous => (previous?.since === Infinity ? previous.value : count(index, timeZone)));
  const tracks: Achievement[] = [];
  for (const { id } of TRACKS) {
    const track = id === 'streak' ? streakTrack(counted.days, blocked) : counted.tracks.get(id);
    if (track)
      tracks.push(track);
  }
  return { tracks };
}
