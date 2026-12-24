/** What the achievements page and Browse say of a track: its name, its figure, its tier and what the next one takes. */
import type { LucideIcon } from 'lucide-react';

import { CalendarCheck, Coins, FilePlus, Flame, Folder, MessageSquareText, MessagesSquare, Moon, Timer, Wrench, Zap } from 'lucide-react';

import type { Achievement, Achievements, TrackId } from '@/core/achievements';

import { TRACKS } from '@/core/achievements';
import { dayKey } from '@/core/aggregate';
import { HOUR_MS } from '@/core/calibration';
import { formatDay, formatFigureCount, formatFullDay, formatInteger } from '@/dashboard/format';
import { plural } from '@/dashboard/insightsData';

export const TIER_NAMES = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'] as const;
const NO_TIER = 'No tier yet';

interface TrackLook {
  name: string;
  icon: LucideIcon;
  /** The word counted after the figure. */
  unit?: 'day' | 'night';
}

const TRACK_LOOKS: Record<TrackId, TrackLook> = {
  activeDays: { name: 'Active days', icon: CalendarCheck, unit: 'day' },
  conversationHours: { name: 'Longest conversation', icon: Timer },
  conversations: { name: 'Conversations', icon: MessagesSquare },
  dayTokens: { name: 'Tokens in a day', icon: Zap },
  linesAdded: { name: 'Lines added', icon: FilePlus },
  nights: { name: 'Nights', icon: Moon, unit: 'night' },
  projects: { name: 'Projects', icon: Folder },
  prompts: { name: 'Prompts', icon: MessageSquareText },
  streak: { name: 'Longest streak', icon: Flame, unit: 'day' },
  tokens: { name: 'Tokens', icon: Coins },
  toolCalls: { name: 'Tool calls', icon: Wrench },
};

const goalsOf = new Map(TRACKS.map(({ id, goals }) => [id, goals]));

/** A track's figure or goal. It never rounds up, so that none reads as a goal it has not reached. */
function formatFigure(id: TrackId, value: number, goal?: number): string {
  // Active time, in hours to one decimal, cut off where rounding would reach the goal.
  if (id === 'conversationHours') {
    const tenths = value / (HOUR_MS / 10);
    const rounded = Math.round(tenths);
    const short = goal !== undefined && value < goal && rounded >= goal / (HOUR_MS / 10) ? Math.floor(tenths) : rounded;
    return `${short / 10} h`;
  }
  const { unit } = TRACK_LOOKS[id];
  if (value >= 1e6)
    return formatFigureCount(value, goal);
  return unit ? plural(value, unit) : formatInteger(value);
}

export interface TrackRow {
  id: TrackId;
  name: string;
  icon: LucideIcon;
  /** "Platinum at 1bn"; absent at diamond. */
  next?: string;
  /** "Gold since 4 Oct", with the year once it is not this one. */
  reached: string;
  /** The figure as a share of the next goal, 0 to 1; 1 at diamond. */
  share: number;
  /** 0 to 5. */
  tier: number;
  value: string;
}

/** A track as its card shows it. */
export function trackRow({ id, since, tier, value }: Achievement, { now, timeZone }: { now: number; timeZone: string }): TrackRow {
  const { name, icon } = TRACK_LOOKS[id];
  const goal = goalsOf.get(id)![tier];
  let reached = NO_TIER;
  if (tier > 0 && since !== undefined) {
    const thisYear = since.slice(0, 4) === dayKey(now, timeZone).slice(0, 4);
    reached = `${TIER_NAMES[tier - 1]} since ${thisYear ? formatDay(since) : formatFullDay(since)}`;
  }
  return {
    id,
    name,
    icon,
    ...goal !== undefined && { next: `${TIER_NAMES[tier]} at ${formatFigure(id, goal)}` },
    reached,
    share: goal === undefined ? 1 : Math.min(1, value / goal),
    tier,
    value: formatFigure(id, value, goal),
  };
}

/** What the image of the achievements shows: each track's figure and its tier alone, over everything stored. */
export interface AchievementsImageData {
  dates: string;
  /** The first stored day, for the file's name. */
  from: string;
  title: string;
  /** Today. */
  to: string;
  /** `medal` is the tier's name, or that there is none yet. */
  tracks: (Pick<TrackRow, 'icon' | 'id' | 'name' | 'share' | 'tier' | 'value'> & { medal: string })[];
}

/** `since` is the first stored day. */
export function achievementsImageData({ tracks }: Achievements, since: string, ctx: { now: number; timeZone: string }): AchievementsImageData {
  const to = dayKey(ctx.now, ctx.timeZone);
  const start = since.slice(0, 4) === to.slice(0, 4) ? formatDay(since) : formatFullDay(since);
  return {
    dates: since === to ? formatFullDay(to) : `${start} – ${formatFullDay(to)}`,
    from: since,
    title: 'Achievements',
    to,
    tracks: tracks.map((track) => {
      const { id, name, icon, share, tier, value } = trackRow(track, ctx);
      return { id, name, icon, medal: tier > 0 ? TIER_NAMES[tier - 1]! : NO_TIER, share, tier, value };
    }),
  };
}

/** The highest tier any track reached and how many are at it, as "3 platinum"; undefined without any tier. */
export function highestTier({ tracks }: Achievements): string | undefined {
  const top = Math.max(0, ...tracks.map(track => track.tier));
  return top === 0 ? undefined : `${tracks.filter(track => track.tier === top).length} ${TIER_NAMES[top - 1]!.toLowerCase()}`;
}
