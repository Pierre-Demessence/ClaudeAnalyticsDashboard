import type { RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { UserKind } from '@/core/year';
import type { History } from '@/dashboard/history';
import type { ShareImageData } from '@/dashboard/shareImageData';

import { dayKey } from '@/core/aggregate';
import { HOUR_MS } from '@/core/calibration';
import { addDays } from '@/core/range';
import { callYears, openingYear } from '@/core/year';
import { streaks } from '@/dashboard/activityData';
import { formatDay, formatDuration, formatInteger, formatMonth, formatPercent, formatTokenCount, formatUsdAmount } from '@/dashboard/format';
import { chartOf, clipName, shareText } from '@/dashboard/shareImageData';
import { lacksPrompts, modelRanking } from '@/dashboard/tokensData';
import { cacheHitOf, cacheHitText, tokensOf } from '@/dashboard/usageData';

export const KIND_LABELS: Record<UserKind, string> = {
  'early-bird': 'Early bird',
  'explorer': 'Explorer',
  'marathoner': 'Marathoner',
  'night-owl': 'Night owl',
  'one-model': 'One-model fan',
  'weekender': 'Weekender',
};

/** The hours of the day that make a kind of user, `to` excluded: the Hours chart draws them solid. */
const KIND_HOURS: Partial<Record<UserKind, [from: number, to: number]>> = { 'early-bird': [5, 9], 'night-owl': [0, 5] };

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
  bar: number;
  name: string;
  /** Its tokens, as written. */
  total: string;
}

export interface YearFigures {
  /** Days of the year with a call, out of those from its start to today. */
  activeDays: number;
  /** The tokens of each of `models` in the chart, one entry per day from `from` to `to`. */
  bars: number[][];
  conversations: number;
  /** The year's other figures, each as a number and the words after it. */
  facts: { label: string; value: string }[];
  /** The first and last day charted. */
  from: string;
  /** The tokens of each hour of the day. */
  hours: number[];
  kind?: { label: string; id: UserKind; why: string };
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

/** What earns the kind, in one line. */
function whyOf(kind: UserKind, { history, hours, total }: { history: History; hours: readonly number[]; total: number }): string {
  const percent = (part: number) => formatPercent(total > 0 ? part / total * 100 : 0);
  const sum = (from: number, to: number) => hours.slice(from, to).reduce((all, value) => all + value, 0);
  switch (kind) {
    case 'night-owl': return `${percent(sum(0, 5))} of your tokens between 00:00 and 05:00`;
    case 'early-bird': return `${percent(sum(5, 9))} of your tokens between 05:00 and 09:00`;
    case 'weekender': return `${percent((history.usage.hours ?? []).filter(row => Number(row.bucket!.split('-')[0]) >= 5).reduce((all, row) => all + tokensOf(row), 0))} of your tokens on Saturday and Sunday`;
    case 'marathoner': return `A conversation of ${hoursText(history.year!.longestConversationMs)}`;
    case 'explorer': return `${formatInteger(history.usage.projectList?.length ?? 0)} projects`;
    case 'one-model': {
      const [top] = modelRanking(history.usage.yearByDay ?? []);
      return `${formatPercent(top?.share ?? 0)} of your tokens on ${top?.series.label}`;
    }
  }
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
      months.push({ bar, name, sum: 0, total: '' });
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
  const kind = history.year?.kind;
  // Lines and prompts need the quality fields: once too many calls lack them, no sum of theirs stands for the year.
  const unknown = lacksPrompts(total);
  const counted = (value = 0, one: string, many: string) => ({ label: value === 1 ? one : many, value: unknown ? '—' : formatInteger(value) });

  return {
    activeDays: active.length,
    bars: chart.bars,
    conversations: total.conversations ?? 0,
    facts: [
      { label: 'at API prices', value: formatUsdAmount(total.cost ?? 0) },
      counted(total.prompts, 'prompt', 'prompts'),
      { label: 'active', value: hoursText(total.activeMs ?? 0) },
      { label: 'in the longest conversation', value: hoursText(history.year?.longestConversationMs ?? 0) },
      { label: total.toolCalls === 1 ? 'tool call' : 'tool calls', value: formatInteger(total.toolCalls ?? 0) },
      counted(total.linesAdded, 'line added', 'lines added'),
      counted(total.linesRemoved, 'line removed', 'lines removed'),
      { label: 'cache hit', value: cacheHitText({ cacheHit: cacheHitOf(total) }) },
    ],
    from,
    hours,
    ...kind && { kind: { id: kind, label: KIND_LABELS[kind], why: whyOf(kind, { history, hours, total: tokens }) } },
    ...kind && KIND_HOURS[kind] && { marked: KIND_HOURS[kind] },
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

/** The image of a year: the page's figures, its days from the first stored one. */
export function yearImageData(history: History, ctx: Pick<RangeContext, 'now' | 'timeZone'>, hidden: boolean): 'empty' | ShareImageData {
  const figures = yearFigures(history, ctx);
  if (!figures)
    return 'empty';
  const { activeDays, bars, conversations, from, kind, months, peak, projects, streak, to, tokens, year } = figures;
  // A year cut short names its first day, then each month starting after it.
  const partial = from !== `${year}-01-01`;
  const [top] = projects;
  return {
    axis: [
      ...partial ? [{ bar: 0, text: formatDay(from) }] : [],
      ...months.slice(partial ? 1 : 0).map(({ bar, name }) => ({ bar, text: name })),
    ],
    bars,
    ...partial && { dates: `since ${formatDay(from)}` },
    facts: [
      { label: 'Longest streak', value: streak?.days === 1 ? '1 day' : `${streak?.days ?? 0} days` },
      ...hidden || !top ? [] : [{ label: 'Top project', value: clipName(top.name) }],
      ...kind ? [{ label: 'Kind of user', value: kind.label }] : [],
    ],
    figures: [
      { label: ['', 'tokens'], value: formatTokenCount(tokens) },
      { label: ['', conversations === 1 ? 'conversation' : 'conversations'], value: formatInteger(conversations) },
      { label: ['active', activeDays === 1 ? 'day' : 'days'], value: formatInteger(activeDays) },
    ],
    from,
    models: figures.models.map(({ name, color, share }) => ({ name, color, share })),
    ...peak && { peak },
    title: String(year),
    to,
  };
}
