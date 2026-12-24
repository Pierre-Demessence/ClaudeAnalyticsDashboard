import type { LucideIcon } from 'lucide-react';

import { Brain, Briefcase, CalendarDays, Compass, House, MessagesSquare, Moon, Network, Shapes, Star, Sunrise, Timer } from 'lucide-react';

import type { RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { FoundKind, UserKind } from '@/core/year';
import type { History } from '@/dashboard/history';
import type { ShareImageData } from '@/dashboard/shareImageData';

import { dayKey } from '@/core/aggregate';
import { HOUR_MS } from '@/core/calibration';
import { addDays } from '@/core/range';
import { streaks } from '@/core/streaks';
import { callYears, KIND_SCALES, openingYear } from '@/core/year';
import { formatDay, formatDuration, formatInteger, formatMonth, formatPercent, formatTokenCount, formatUsdAmount } from '@/dashboard/format';
import { chartOf, clipName, shareText } from '@/dashboard/shareImageData';
import { lacksPrompts, modelRanking } from '@/dashboard/tokensData';
import { cacheHitOf, cacheHitText, tokensOf } from '@/dashboard/usageData';

/** What names each kind of user, its icon, its line and the words after its figure; "your tokens" are the reader's. */
const KINDS: Record<UserKind, { name: string; line: string; words: string }> = {
  'all-rounder': { name: 'All-rounder', line: 'A bit of everything, at any hour.', words: '' },
  'conductor': { name: 'Conductor', line: 'Why play when you can conduct?', words: 'of your tokens went to subagents' },
  'deep-thinker': { name: 'Deep thinker', line: 'Never in a hurry to answer.', words: 'of what Claude wrote was thinking' },
  'early-bird': { name: 'Early bird', line: 'Done before the first meeting.', words: 'of your tokens between 05:00 and 09:00' },
  'explorer': { name: 'Explorer', line: 'There is always room for one more project.', words: 'projects with over 1% of your tokens each' },
  'homebody': { name: 'Homebody', line: 'There is no place like the main project.', words: 'of your tokens on one project' },
  'juggler': { name: 'Juggler', line: 'Never just one conversation at a time.', words: 'conversations on a usual day' },
  'marathoner': { name: 'Marathoner', line: 'One more prompt, for hours.', words: 'in one conversation' },
  'night-owl': { name: 'Night owl', line: 'The best ideas come after midnight.', words: 'of your tokens between 00:00 and 05:00' },
  'nine-to-fiver': { name: 'Nine-to-fiver', line: 'Laptop closed, day done.', words: 'of your tokens on weekdays, 09:00–18:00' },
  'one-model': { name: 'One-model fan', line: 'Why change a winning model?', words: 'of your tokens on' },
  'weekender': { name: 'Weekender', line: 'Monday to Friday is just the warm-up.', words: 'of your tokens on Saturday and Sunday' },
};

export const KIND_ICONS: Record<UserKind, LucideIcon> = {
  'all-rounder': Shapes,
  'conductor': Network,
  'deep-thinker': Brain,
  'early-bird': Sunrise,
  'explorer': Compass,
  'homebody': House,
  'juggler': MessagesSquare,
  'marathoner': Timer,
  'night-owl': Moon,
  'nine-to-fiver': Briefcase,
  'one-model': Star,
  'weekender': CalendarDays,
};

/** The hours of the day that make a kind of user, `to` excluded: the Hours chart draws them solid. */
const KIND_HOURS: Partial<Record<UserKind, [from: number, to: number]>> = { 'early-bird': [5, 9], 'night-owl': [0, 5] };

/** A kind of user as the page and the images show it. */
export interface KindCard {
  id: UserKind;
  /** "Night owl", or "Almost juggler". */
  name: string;
  line: string;
  /** What earns it: the figure, then its words. An All-rounder has none. */
  proof?: { figure: string; words: string };
}

/** The largest projects the page lists. */
const PROJECTS_SHOWN = 3;

/** Which year the page shows, and which it offers. */
export interface YearChoice {
  /** Absent without any stored call. */
  year?: number;
  /** The years with a call, oldest first. */
  years: number[];
  /** The year shown has no call. */
  empty: boolean;
  /** The first stored day ("28 Sept"), when the year shown is the one it cuts short. */
  since?: string;
}

/** The year to show, `asked` by the hash or the one the review opens on, from the stored days with a call, oldest first. */
export function yearChoice(days: readonly string[], ctx: Pick<RangeContext, 'now' | 'timeZone'>, asked?: number): YearChoice {
  const years = callYears(days);
  const year = days.length === 0 ? undefined : asked ?? openingYear(days, ctx);
  const [first] = days;
  const cut = first !== undefined && first.startsWith(`${year}-`) && first > `${year}-01-01`;
  return { empty: year !== undefined && !years.includes(year), ...cut && { since: formatDay(first) }, ...year !== undefined && { year }, years };
}

export interface YearMonth {
  /** The bar its first day has. */
  name: string;
  bar: number;
  /** Its tokens, as written. */
  total: string;
}

type FactId = 'active' | 'added' | 'cache' | 'cost' | 'longest' | 'prompts' | 'removed' | 'tools';

export interface YearFigures {
  /** Days of the year with a call, out of those from its start to today. */
  activeDays: number;
  /** The tokens of each of `models` in the chart, one entry per day from `from` to `to`. */
  bars: number[][];
  conversations: number;
  /** The year's other figures, each as a number and the words after it. */
  facts: { id: FactId; label: string; value: string }[];
  /** The first and last day charted. */
  from: string;
  /** The tokens of each hour of the day. */
  hours: number[];
  /** The kinds of user, the main one first. */
  kinds: KindCard[];
  /** The hours drawn solid, `to` excluded. */
  marked?: [from: number, to: number];
  models: { name: string; color: string; share: string; total: string; weight: number }[];
  months: YearMonth[];
  peak?: { bar: number; text: string };
  /** The largest projects; `width` is the tokens as a share (0–1) of the first's. */
  projects: { id: string; name: string; share: string; total: string; width: number }[];
  /** The longest streak within the year: its first bar and how many it spans. */
  streak?: { bar: number; days: number };
  to: string;
  tokens: number;
  year: number;
}

/** "45 min" under an hour, then "10.8 h", and whole hours from 100. */
function hoursText(ms: number): string {
  if (ms < HOUR_MS)
    return formatDuration(ms);
  const hours = ms / HOUR_MS;
  return `${hours < 100 ? (Math.round(hours * 10) / 10).toString() : formatInteger(hours)} h`;
}

/** The tokens of each hour of the day, from the weekday-hour rows. */
function byHour(rows: readonly UsageQueryRow[]): number[] {
  const hours = Array.from<number>({ length: 24 }).fill(0);
  for (const row of rows)
    hours[Number(row.bucket!.split('-')[1])]! += tokensOf(row);
  return hours;
}

/** A kind's figure as written. An "Almost" one never reads as having reached its start. */
function figureOf({ id, almost, value }: FoundKind): string {
  const start = KIND_SCALES.find(scale => scale.id === id)!.start;
  if (id === 'marathoner')
    return hoursText((almost ? Math.min(value, start - 0.1) : value) * HOUR_MS);
  const whole = almost ? Math.min(Math.round(value), start - 1) : Math.round(value);
  return id === 'explorer' || id === 'juggler' ? formatInteger(whole) : formatPercent(whole);
}

/** The year's kinds as shown, the main one first. */
function kindCards(history: History): KindCard[] {
  return (history.year?.kinds ?? []).map((found) => {
    const { id, almost } = found;
    const { name, line, words } = KINDS[id];
    const card = { id, name: almost ? `Almost ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name, line };
    if (id === 'all-rounder')
      return card;
    // The family with the most tokens is the one a fan is of.
    const of = id === 'one-model' ? ` ${modelRanking(history.usage.yearByDay ?? [])[0]!.series.label}` : '';
    return { ...card, proof: { figure: figureOf(found), words: `${words}${of}` } };
  });
}

/** What the page and the year's image say, from the answer of `view=year`; undefined for a year without a call. */
export function yearFigures(history: History, ctx: Pick<RangeContext, 'now' | 'timeZone'>): YearFigures | undefined {
  const { blockedDays = [], range, usage } = history;
  const total = usage.yearTotals?.[0];
  const stored = (usage.days ?? []).map(row => row.bucket!);
  if (!total || stored.length === 0)
    return undefined;
  const year = Number(dayKey(range.from, ctx.timeZone).slice(0, 4));

  // The charts start at the first stored day, and stop at today.
  const newYear = `${year}-01-01`;
  const from = stored[0]! > newYear ? stored[0]! : newYear;
  const to = dayKey(Math.min(range.to - 1, ctx.now), ctx.timeZone);
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1))
    days.push(day);

  const rows = usage.yearByDay ?? [];
  const chart = chartOf(rows, days, 'day', 'tokens');
  const ranking = modelRanking(rows);
  const tokens = tokensOf(total);

  const months: (YearMonth & { sum: number })[] = [];
  days.forEach((day, bar) => {
    const name = formatMonth(day);
    if (months.at(-1)?.name !== name)
      months.push({ name, bar, sum: 0, total: '' });
    months.at(-1)!.sum += chart.bars[bar]!.reduce((all, value) => all + value, 0);
  });

  const inYear = (day: string) => day.startsWith(`${year}-`);
  const active = stored.filter(inYear);
  // Cut at both ends of the year: neither a day with a call nor a blocked one outside it counts.
  const { longest } = streaks(active, blockedDays.filter(({ day }) => inYear(day)), ctx);
  const streakBar = longest ? days.indexOf(longest.from) : -1;

  const projects = [...usage.projectList ?? []].sort((a, b) => tokensOf(b) - tokensOf(a)).slice(0, PROJECTS_SHOWN);
  const largest = projects[0] ? tokensOf(projects[0]) : 0;

  const hours = byHour(usage.hours ?? []);
  const kinds = kindCards(history);
  const main = kinds[0]?.id;
  // Lines and prompts need the quality fields: once too many calls lack them, no sum of theirs stands for the year.
  const unknown = lacksPrompts(total);
  const counted = (id: FactId, value: number | undefined, one: string, many: string) => ({ id, label: value === 1 ? one : many, value: unknown ? '—' : formatInteger(value ?? 0) });

  return {
    activeDays: active.length,
    bars: chart.bars,
    conversations: total.conversations ?? 0,
    from,
    hours,
    kinds,
    facts: [
      { id: 'cost', label: 'at API prices', value: formatUsdAmount(total.cost ?? 0) },
      counted('prompts', total.prompts, 'prompt', 'prompts'),
      { id: 'active', label: 'active', value: hoursText(total.activeMs ?? 0) },
      { id: 'longest', label: 'in the longest conversation', value: hoursText(history.year?.longestConversationMs ?? 0) },
      { id: 'tools', label: total.toolCalls === 1 ? 'tool call' : 'tool calls', value: formatInteger(total.toolCalls ?? 0) },
      counted('added', total.linesAdded, 'line added', 'lines added'),
      counted('removed', total.linesRemoved, 'line removed', 'lines removed'),
      { id: 'cache', label: 'cache hit', value: cacheHitText({ cacheHit: cacheHitOf(total) }) },
    ],
    ...main && KIND_HOURS[main] && { marked: KIND_HOURS[main] },
    models: ranking.map(({ series, share, total: amount }) => ({ name: series.label, color: series.color, share: shareText(share), total: formatTokenCount(amount), weight: amount })),
    months: months.map(({ sum, ...month }) => ({ ...month, total: formatTokenCount(sum) })),
    ...chart.peak && { peak: chart.peak },
    projects: projects.map(row => ({ id: row.key!, name: row.name ?? '', share: shareText(tokens > 0 ? tokensOf(row) / tokens * 100 : 0), total: formatTokenCount(tokensOf(row)), width: largest > 0 ? tokensOf(row) / largest : 0 })),
    ...longest && streakBar >= 0 && { streak: { bar: streakBar, days: longest.days } },
    to,
    tokens,
    year,
  };
}

interface PartImage {
  dates: string;
  title: string;
}

export type HoursImageData = PartImage & Pick<YearFigures, 'hours' | 'marked'> & { kind?: { label: string; id: UserKind; why: string[] } };
export type NumbersImageData = PartImage & { numbers: { label: string; value: string }[] };
export type ProjectsImageData = PartImage & Pick<YearFigures, 'projects'>;

/** The images of a year: the top of the page, then its projects, its hours and its other figures. */
export interface YearImagesData {
  hours: HoursImageData;
  numbers: NumbersImageData;
  projects: ProjectsImageData;
  usage: ShareImageData;
}

/** The order of the numbers in their image, in rows of two. */
const NUMBERS: readonly FactId[] = ['cost', 'prompts', 'active', 'longest', 'tools', 'cache', 'added', 'removed'];

/** What the images of a year show, all of it figures of the page. */
export function yearImagesData(history: History, ctx: Pick<RangeContext, 'now' | 'timeZone'>, hidden: boolean): 'empty' | YearImagesData {
  const figures = yearFigures(history, ctx);
  if (!figures)
    return 'empty';
  const { facts, hours, kinds, marked, projects, year } = figures;
  const [kind] = kinds;
  const usage = topImageData(figures, hidden);
  const dates = usage.dates ? `${year}, ${usage.dates}` : String(year);
  return {
    // Hidden names are numbered by rank here: the numbers the dashboard gives them mean nothing to others.
    projects: { dates, projects: hidden ? projects.map((project, i) => ({ ...project, name: `Project ${i + 1}` })) : projects, title: projects.length === 1 ? 'Top project' : 'Top projects' },
    usage,
    hours: {
      dates,
      hours,
      // Others read the image: it never says "your".
      ...kind?.proof && { kind: { id: kind.id, label: kind.name, why: [kind.proof.figure, kind.proof.words.replace(' your ', ' the ')] } },
      ...marked && { marked },
      title: 'Hours',
    },
    numbers: {
      dates,
      title: 'Numbers',
      numbers: NUMBERS.map((id) => {
        const { label, value } = facts.find(fact => fact.id === id)!;
        return { label: id === 'longest' ? 'longest conversation' : label, value };
      }),
    },
  };
}

/** The image of the top of the page: its headline numbers, and its days from the first stored one. */
function topImageData({ activeDays, bars, conversations, from, kinds, models, months, peak, projects, streak, to, tokens, year }: YearFigures, hidden: boolean): ShareImageData {
  // A year cut short names its first day, then each month starting after it.
  const partial = from !== `${year}-01-01`;
  const [top] = projects;
  return {
    bars,
    axis: [
      ...partial ? [{ bar: 0, text: formatDay(from) }] : [],
      ...months.slice(partial ? 1 : 0).map(({ name, bar }) => ({ bar, text: name })),
    ],
    ...partial && { dates: `since ${formatDay(from)}` },
    from,
    models: models.map(({ name, color, share }) => ({ name, color, share })),
    facts: [
      { label: 'Longest streak', value: streak?.days === 1 ? '1 day' : `${streak?.days ?? 0} days` },
      ...hidden || !top ? [] : [{ label: 'Top project', value: clipName(top.name) }],
      ...kinds[0] ? [{ label: 'Kind of user', value: kinds[0].name }] : [],
    ],
    figures: [
      { label: ['', 'tokens'], value: formatTokenCount(tokens) },
      { label: ['', conversations === 1 ? 'conversation' : 'conversations'], value: formatInteger(conversations) },
      { label: ['active', activeDays === 1 ? 'day' : 'days'], value: formatInteger(activeDays) },
    ],
    ...peak && { peak },
    title: String(year),
    to,
  };
}
