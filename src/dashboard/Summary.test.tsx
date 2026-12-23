import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiEvent, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { formatClock, formatLastDay } from '@/dashboard/format';
import { StatusBar } from '@/dashboard/StatusBar';
import { SummaryView } from '@/dashboard/Summary';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();

/** Ten days of steady use, so the weekly projection is a trend and the week in progress has messages. */
const records: UsageRecord[] = Array.from({ length: 10 }, (_, i) => ({
  cacheRead: 0,
  cacheWrite1h: 0,
  cacheWrite5m: 0,
  input: 0,
  key: `k${i}`,
  model: 'claude-opus-5-5',
  output: 100_000,
  project: 'p',
  ts: new Date(NOW - (i + 1) * 3_600_000).toISOString(),
}));

/** A reading `ago` ms old, with a 5-hour window unless `fiveHour` is left out. */
function summary({ ago = 3_600_000, fiveHour = 10, weekly = 95 }: { ago?: number; fiveHour?: number | null; weekly?: number } = {}): Summary {
  return {
    ...buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [{ from: new Date(NOW - 30 * DAY_MS).toISOString(), plan: 'pro', source: 'detected' }],
      records,
      timeZone: 'UTC',
      snapshots: [{
        ...(fiveHour === null ? {} : { fiveHour, fiveHourResetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() }),
        source: 'endpoint',
        ts: new Date(NOW - ago).toISOString(),
        weekly,
        weeklyResetsAt: new Date(NOW + 3 * DAY_MS).toISOString(),
      }],
    }),
    status: {},
  };
}

function renderSummary(data: Summary) {
  render(<TipProvider><SummaryView summary={data} /></TipProvider>);
  return document.querySelector<HTMLElement>('.summary-limits')!;
}

/**
 * The parts of a bar or card that carry the limits: the meters' labels, the numbers, the chip, the projection and the reset text.
 * The card writes two things differently on purpose, as the board draws it: its chip adds when the cap is expected and its reset is a
 * clock time, so the chip is compared by its label and the reset by its presence.
 */
function facts(root: Element) {
  const text = (selector: string) => Array.from(root.querySelectorAll(selector), el => el.textContent);
  return {
    approximate: root.querySelector('button[aria-label="Why this number is an estimate"]') !== null,
    chips: text('.status-pill').map(value => value!.split(' · ')[0]),
    meters: Array.from(root.querySelectorAll('[role="img"]'), el => el.getAttribute('aria-label')),
    numbers: text('.status-number, .summary-number'),
    projection: text('.status-cap-text, .status-muted').filter(value => value!.startsWith('→')),
    resets: text('.status-muted').filter(value => value!.startsWith('resets')).map(() => 'resets'),
    unread: text('.status-muted').filter(value => value === 'No reading yet'),
  };
}

function barOf(data: Summary) {
  const { container } = render(<TipProvider><StatusBar busy={false} onRefresh={vi.fn()} summary={data} /></TipProvider>);
  return container.querySelector('.status-bar')!;
}

describe('summary', () => {
  afterEach(cleanup);

  it('leads with the Limits card, whose head links Overview, then the week in progress', () => {
    const card = renderSummary(summary());
    expect(within(card).getByRole('heading', { name: 'Limits' })).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'Overview' }).getAttribute('href')).toBe('#/overview');
    expect(screen.getByRole('heading', { name: 'This week' })).toBeTruthy();
    expect(card.compareDocumentPosition(screen.getByRole('heading', { name: 'This week' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the weekly number, projection and chip, and the 5-hour number and reset', () => {
    const card = renderSummary(summary());
    expect(within(card).getByRole('img', { name: /^Weekly limit 95% used, projected \d+%$/ })).toBeTruthy();
    expect(within(card).getByRole('img', { name: '5-hour session 10% used' })).toBeTruthy();
    expect(card.querySelector('.status-pill')!.textContent).toMatch(/^Cap likely · (today|\w+ \d+ \w+), \d\d:\d\d$/);
    expect(card.querySelector('.status-cap-text')!.textContent).toMatch(/^→ \d+%$/);
    expect(card.textContent).toMatch(/5-hour.*10%.*resets \d\d:\d\d/);
  });

  it('adds when the cap is expected to the chip only when one is', () => {
    const card = renderSummary(summary({ weekly: 33 }));
    expect(card.querySelector('.status-pill')!.textContent).toBe('On track');
  });

  it('draws the limit line on the weekly bar only, while the status bar draws it on both', () => {
    const card = renderSummary(summary());
    expect(within(card).getByRole('img', { name: /^Weekly/ }).querySelector('.mini-limit')).not.toBeNull();
    expect(within(card).getByRole('img', { name: /^5-hour/ }).querySelector('.mini-limit')).toBeNull();
    cleanup();
    expect(barOf(summary()).querySelectorAll('.mini-limit')).toHaveLength(2);
  });

  it('shows the 5-hour reset time on hover', () => {
    renderSummary(summary());
    fireEvent.focus(screen.getByText(/^resets \d\d:\d\d$/));
    expect(screen.getByRole('tooltip').textContent).toMatch(/^Resets (today|\w+ \d+ \w+), \d/);
  });

  // The bar and the card render the same state from one module: each case is a state of AC10.
  const states: [string, () => Summary][] = [
    ['a cap expected', () => summary()],
    ['no cap expected', () => summary({ weekly: 33 })],
    ['99.6% and 99.9%, one decimal', () => summary({ fiveHour: 99.96, weekly: 99.6 })],
    ['a stale reading', () => summary({ ago: 8 * HOUR_MS })],
    ['no 5-hour session', () => summary({ fiveHour: null })],
    ['no reading yet', () => ({ ...summary(), current: undefined, fiveHourSession: undefined })],
    ['an estimate without a reading', () => {
      const data = summary();
      return { ...data, current: { ...data.current!, estimatedNow: 40, forecast: undefined, withoutReading: true } };
    }],
    ['no projection', () => {
      const data = summary();
      return { ...data, current: { ...data.current!, forecast: undefined } };
    }],
  ];

  it.each(states)('says what the status bar says for %s', (_name, make) => {
    const data = make();
    const bar = facts(barOf(data));
    cleanup();
    expect(facts(renderSummary(data))).toEqual(bar);
  });

  it('shows no reading yet in the weekly row, without a meter', () => {
    const card = renderSummary({ ...summary(), current: undefined, fiveHourSession: undefined });
    expect(card.textContent).toContain('No reading yet');
    expect(card.querySelector('[role="img"]')).toBeNull();
    expect(card.textContent).not.toContain('5-hour');
  });

  it('prints an estimate with ≈ and, for a stale reading, a warning that explains it', () => {
    const card = renderSummary(summary({ ago: 8 * HOUR_MS }));
    expect(card.querySelector('.summary-number')!.textContent).toMatch(/^≈ 9\d%$/);
    fireEvent.focus(within(card).getByRole('button', { name: 'Why this number is an estimate' }));
    expect(screen.getByRole('tooltip').textContent).toContain('Last reading 8 hours ago');
  });

  it('leaves out the 5-hour row without a session', () => {
    const card = renderSummary(summary({ fiveHour: null }));
    expect(card.textContent).not.toContain('5-hour');
    expect(within(card).queryByRole('img', { name: /^5-hour/ })).toBeNull();
  });
});

describe('summary, this week', () => {
  /** Thursday noon, in a weekly window running from Monday 5 Oct 00:00 to Monday 12 Oct. */
  const THURSDAY = Date.parse('2026-10-08T12:00:00Z');

  beforeEach(() => vi.useFakeTimers({ now: THURSDAY, toFake: ['Date'] }));
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const call = (ts: string, output: number, cacheRead: number, sessionId: string): UsageRecord => ({ cacheRead, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: ts, model: 'claude-opus-5-5', output, project: 'p', sessionId, ts });

  const earlier = [
    // Three days in a row, the longest streak.
    call('2026-09-14T10:00:00Z', 1, 0, 'a'),
    call('2026-09-15T10:00:00Z', 1, 0, 'a'),
    call('2026-09-16T10:00:00Z', 1, 0, 'a'),
    // The week before, inside the three and a half days elapsed in this one.
    call('2026-09-29T10:00:00Z', 1_000_000, 1_000_000, 'b'),
  ];
  const thisWeek = [
    call('2026-10-06T10:00:00Z', 1_000_000, 2_000_000, 'c'),
    call('2026-10-07T10:00:00Z', 500_000, 500_000, 'd'),
  ];

  const weekSummary = (calls: UsageRecord[], events: ApiEvent[] = []): Summary => ({
    ...buildSummary({
      endpointEnabled: true,
      events,
      now: THURSDAY,
      planHistory: [],
      records: calls,
      snapshots: [{ source: 'endpoint', ts: '2026-10-08T11:00:00Z', weekly: 30, weeklyResetsAt: '2026-10-12T00:00:00Z' }],
      timeZone: 'UTC',
    }),
    status: {},
  });

  const renderWeek = (data: Summary, filters?: Parameters<typeof SummaryView>[0]['filters']) => {
    render(<TipProvider><SummaryView filters={filters} summary={data} /></TipProvider>);
    return screen.getByRole('heading', { name: 'This week' }).closest('section')!;
  };
  const tileTexts = (card: Element) => Array.from(card.querySelectorAll('.tile'), tile => [tile.querySelector('.tile-label')!.textContent, tile.querySelector('.tile-value')!.textContent, tile.querySelector('.trend-change')!.textContent]);

  it('shows its tokens, output and conversations against the same span of the week before, and the streak', () => {
    const card = renderWeek(weekSummary([...earlier, ...thisWeek]));
    expect(tileTexts(card)).toEqual([
      ['Tokens', '4.00m', 'Up 100%'],
      ['Output', '1.50m', 'Up 50%'],
      ['Conversations', '2', 'Up 100%'],
      ['Streak', '2 days', 'longest 3'],
    ]);
    expect(card.querySelectorAll('.sparkline')).toHaveLength(3);
    // A count of conversations reads as one, not as tokens.
    fireEvent.focus(card.querySelectorAll('.tile')[2]!.querySelector('.sparkline-at')!);
    expect(screen.getByRole('tooltip').textContent).toMatch(/\n\d+$/);
  });

  it('counts the days the weekly limit took in the streak', () => {
    // Out of the limit on Tuesday 29 Sept until the evening of Monday 5 Oct.
    const hit: ApiEvent = { key: 'e', kind: 'limit', limitType: 'seven_day', resetsAt: '2026-10-05T20:00:00Z', ts: '2026-09-29T10:01:00Z' };
    expect(tileTexts(renderWeek(weekSummary([...earlier, ...thisWeek], [hit])))[3]).toEqual(['Streak', '9 days', 'longest 9']);
  });

  it('shows no change when the week before starts before the first stored call', () => {
    const card = renderWeek(weekSummary(thisWeek));
    expect(tileTexts(card).map(([, , change]) => change)).toEqual(['', '', '', 'longest 2']);
  });

  it('says there is no call yet this week', () => {
    const card = renderWeek(weekSummary(earlier));
    expect(within(card).getByText('No calls this week yet.')).toBeTruthy();
    expect(card.querySelector('.tile')).toBeNull();
    expect(within(card).getByRole('link', { name: 'Tokens' })).toBeTruthy();
  });

  const recentCard = () => screen.queryByRole('heading', { name: 'Recent conversations' })?.closest('section');
  const recentRows = () => within(recentCard()!).getAllByRole('link').slice(1).map(link => [link.querySelector('.list-title')!.textContent, link.querySelector('.list-sub')!.textContent, link.querySelector('.list-value')!.textContent]);

  it('lists the three latest conversations by last call under it, each over all its calls', () => {
    const data = weekSummary([...earlier, ...thisWeek, call('2026-10-08T09:30:00Z', 100, 0, 'b')]);
    const recent = data.usage.recent.map(conversation => (conversation.sessionId === 'd' ? { ...conversation, title: 'Fix the picker' } : conversation));
    renderWeek({ ...data, usage: { ...data.usage, recent } });
    // The dates are written in the tests' own time zone, as the app writes them in the browser's.
    const when = (ts: string) => formatLastDay(Date.parse(ts), THURSDAY, `today, ${formatClock(ts)}`);
    expect(recentRows()).toEqual([
      ['p', when('2026-10-08T09:30:00Z'), '2.00m'],
      ['Fix the picker', `p · ${when('2026-10-07T10:00:00Z')}`, '1.00m'],
      ['p', when('2026-10-06T10:00:00Z'), '3.00m'],
    ]);
    const card = recentCard()!;
    expect(screen.getByRole('heading', { name: 'This week' }).compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('links each to its page, and All to the list without the filters', () => {
    renderWeek(weekSummary(thisWeek), { projects: ['abc'], unit: 'usd' });
    const links = within(recentCard()!).getAllByRole('link');
    expect(links.map(link => link.getAttribute('href'))).toEqual(['#/conversations?unit=usd', '#/conversations/d?project=abc&unit=usd', '#/conversations/c?project=abc&unit=usd']);
    expect(links[0]!.getAttribute('aria-label')).toBe('All conversations');
  });

  it('links All to the list\'s default range, whatever period is picked, since the rows are the latest calls', () => {
    render(<TipProvider><SummaryView picked={{ usage: { back: 1, kind: 'preset', preset: 'week' } }} summary={weekSummary(thisWeek)} /></TipProvider>);
    expect(within(recentCard()!).getByRole('link', { name: 'All conversations' }).getAttribute('href')).toBe('#/conversations');
  });

  it('has no card without a conversation', () => {
    renderWeek(weekSummary([]));
    expect(recentCard()).toBeUndefined();
  });

  it('links Tokens on This week without the filters, in the unit picked', () => {
    const card = renderWeek(weekSummary(thisWeek), { projects: ['abc'], unit: 'usd' });
    expect(within(card).getByRole('link', { name: 'Tokens' }).getAttribute('href')).toBe('#/tokens?range=week&unit=usd');
    // Its own figures stay in tokens.
    expect(tileTexts(card)[0]![1]).toBe('4.00m');
    cleanup();
    expect(within(renderWeek(weekSummary(thisWeek))).getByRole('link', { name: 'Tokens' }).getAttribute('href')).toBe('#/tokens?range=week');
  });
});

describe('summary, this week\'s biggest lever', () => {
  afterEach(cleanup);

  const leverCard = () => screen.queryByRole('heading', { name: 'This week\'s biggest lever' })?.closest('section');
  const withLever = (data: Summary): Summary => ({ ...data, usage: { ...data.usage, lever: { amount: 45.2, count: 573, kind: 'results' } } });

  it('names the tip between This week and Recent conversations', () => {
    const data = withLever(summary());
    const recent = [{ last: NOW, project: { name: 'app', path: 'app' }, sessionId: 's', tokens: 1 }];
    renderSummary({ ...data, usage: { ...data.usage, recent } });
    const card = leverCard()!;
    expect(card.querySelector('.summary-tip')!.textContent).toBe('$45.20573 tool results over 10,000 tokensRead large files in parts: every later call reads them again.');
    expect(screen.getByRole('heading', { name: 'This week' }).compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(screen.getByRole('heading', { name: 'Recent conversations' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens Insights on This week, without the filters and in the unit picked', () => {
    render(<TipProvider><SummaryView filters={{ projects: ['abc'], unit: 'usd' }} summary={withLever(summary())} /></TipProvider>);
    expect(within(leverCard()!).getByRole('link', { name: 'Insights' }).getAttribute('href')).toBe('#/insights?range=week&unit=usd');
  });

  it('has no card without a tip', () => {
    renderSummary(summary());
    expect(leverCard()).toBeUndefined();
  });
});
