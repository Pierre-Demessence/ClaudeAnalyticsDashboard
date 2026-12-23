import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { buildRanged } from '@/core/ranged';
import { Activity } from '@/dashboard/Activity';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

/** Wednesday 9 Dec 2026. */
const NOW = Date.parse('2026-12-09T18:00:00Z');
/** Wednesday 25 Nov to today: 15 days. */
const TWO_WEEKS: RangeChoice = { from: '2026-11-25', kind: 'custom', to: '2026-12-09' };

/** The tooltip text `el` shows when focused. */
function tipOf(el: Element): string {
  fireEvent.focus(el);
  const text = screen.getByRole('tooltip').textContent ?? '';
  fireEvent.blur(el);
  return text;
}

/** A million output tokens by default. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts, model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

/** A long run in September, a busy Tuesday, then the three days up to yesterday. */
const RECORDS = [
  ...[1, 2, 3, 4, 5].map(n => rec(`2026-09-0${n}T10:00:00Z`)),
  rec('2026-12-01T14:30:00Z', { cacheRead: 2_000_000 }),
  rec('2026-12-06T09:00:00Z'),
  rec('2026-12-07T09:00:00Z'),
  rec('2026-12-08T09:00:00Z'),
];

/** The Activity tab over `choice`. */
function renderTab(records: UsageRecord[] = RECORDS, choice: RangeChoice = TWO_WEEKS) {
  const input: SummaryInput = { endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC' };
  const { view } = viewOver(input, choice, undefined, 'activity');
  return render(<Activity view={view} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const tileTexts = () => [...screen.getByLabelText('Activity totals').querySelectorAll('.tile')].map(tile => ['.tile-label', '.tile-value', '.tile-foot'].map(part => tile.querySelector(part)!.textContent));

describe('activity tab', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('opens on active days, both streaks, the busiest day and the busiest hour, in tokens', () => {
    renderTab();
    expect(tileTexts()).toEqual([
      ['Active days', '4', 'of 15'],
      ['Current streak', '3 days', 'since Sun 6 Dec'],
      // All the stored days, not the range's.
      ['Longest streak', '5 days', '1 Sept – 5 Sept'],
      ['Busiest day', '3.00m', 'Tue 1 Dec'],
      ['Busiest hour', '14:00–15:00', 'on Tuesdays'],
    ]);
  });

  it('adds the year to a streak of a past one, and reads one day in the singular', () => {
    renderTab([rec('2025-11-03T10:00:00Z'), rec('2025-11-04T10:00:00Z'), rec('2026-12-09T10:00:00Z')]);
    expect(tileTexts()[1]).toEqual(['Current streak', '1 day', 'since Wed 9 Dec']);
    expect(tileTexts()[2]).toEqual(['Longest streak', '2 days', '3 Nov – 4 Nov 2025']);
  });

  it('says there is no current streak without a call today or yesterday', () => {
    renderTab([rec('2026-12-01T10:00:00Z')]);
    expect(tileTexts()[1]).toEqual(['Current streak', '0 days', '']);
  });

  it('draws the 12 months to today, with their total and a readout per day', () => {
    renderTab();
    const calendar = card('Past 12 months');
    expect(calendar.querySelector('.card-subtitle')!.textContent).toBe('11.0m tokens since 1 Sept');
    const days = calendar.querySelectorAll('.year-grid .activity-cell');
    expect(days).toHaveLength(365);
    expect(tipOf(days[364 - 8]!)).toBe('Tue 1 Dec\n3.00m tokens');
    expect(tipOf(days[364]!)).toBe('Wed 9 Dec\nNo usage');
    expect(days[364 - 8]!.classList).toContain('activity-level-4');
    expect(days[364 - 3]!.classList).toContain('activity-level-2');
    expect(days[364]!.classList).toContain('activity-level-0');
    expect([...calendar.querySelectorAll('.year-weekdays span')].map(span => span.textContent)).toEqual(['Mon', '', 'Wed', '', 'Fri', '', '']);
  });

  it('stripes the days the weekly limit took, counts them in the streak and keys them', () => {
    // Out of the limit on Friday 4 Dec at 20:00, until Sunday 6 Dec at 21:00.
    const events: SummaryInput['events'] = [{ key: 'e', kind: 'limit', limitType: 'seven_day', resetsAt: '2026-12-06T21:00:00Z', ts: '2026-12-04T20:00:00Z' }];
    const records = [rec('2026-12-04T10:00:00Z'), rec('2026-12-07T09:00:00Z'), rec('2026-12-08T09:00:00Z')];
    const { view } = viewOver({ endpointEnabled: true, events, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC' }, TWO_WEEKS, undefined, 'activity');
    render(<Activity view={view} />, { wrapper: TipProvider });
    expect(tileTexts().slice(0, 2)).toEqual([['Active days', '3', 'of 15'], ['Current streak', '5 days', 'since Fri 4 Dec']]);
    const calendar = card('Past 12 months');
    const blocked = [...calendar.querySelectorAll('.year-grid .activity-blocked')];
    expect(blocked.map(tipOf)).toEqual(['Sat 5 Dec\nBlocked by the weekly limit all day', 'Sun 6 Dec\nBlocked by the weekly limit until 21:00']);
    expect(calendar.querySelector('.activity-key')!.textContent).toBe('Weekly limitLessMore');
    expect(card('When you work').querySelector('.activity-key')!.textContent).toBe('LessMore');
  });

  it('gives each weekday hour its average over the range', () => {
    renderTab();
    const hours = card('When you work');
    expect(hours.querySelector('.card-subtitle')!.textContent).toBe('average tokens per hour');
    const cells = hours.querySelectorAll('.hours-cells .activity-cell');
    expect(cells).toHaveLength(7 * 24);
    // 3m tokens over the two Tuesdays of the range.
    expect(tipOf(cells[24 + 14]!)).toBe('Tue 14:00–15:00\n1.50m tokens on average');
    expect(within(hours).getByRole('img').getAttribute('aria-label')).toBe('Average tokens per weekday and hour; busiest Tuesdays 14:00–15:00');
    expect([...hours.querySelectorAll('.hours-day')].map(span => span.textContent)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', '']);
  });

  it('holds its two cards across the full width, each with its Less to More key', () => {
    renderTab();
    for (const name of ['Past 12 months', 'When you work']) {
      expect(card(name).closest('.card-cell')!.classList.contains('span-12'), name).toBe(true);
      expect(card(name).querySelector('.activity-key')!.textContent, name).toBe('LessMore');
      expect(card(name).querySelectorAll('.activity-key .activity-cell'), name).toHaveLength(5);
    }
  });

  it('holds none of the cards of the other views', () => {
    renderTab();
    for (const name of ['Tokens per day', 'Where output goes', 'Who spends it', 'By project', 'Conversations by size', 'By skill or command', 'What stays in the context', 'First call of a conversation', 'Far above your usual', 'Cache hit', 'Why the cache was written', 'By day', 'Session list'])
      expect(screen.queryByRole('heading', { name }), name).toBeNull();
  });

  describe('unit and filters', () => {
    // Two Opus 5.5 calls ($20 each) on the busy Tuesday, a Haiku 4.5 one ($5) a week later.
    const calls = [
      rec('2026-12-01T14:30:00Z'),
      rec('2026-12-01T14:40:00Z'),
      rec('2026-12-08T09:00:00Z', { model: 'claude-haiku-4-5' }),
    ];
    const subtitle = (name: string) => card(name).querySelector('.card-subtitle')!.textContent;

    /** The tab under `filters`, its data as the server answers them. */
    function renderFiltered(filters: { models?: string[]; unit?: 'usd' }, onFilter = vi.fn()) {
      const input: SummaryInput = { endpointEnabled: true, now: NOW, planHistory: [], records: calls, snapshots: [], timeZone: 'UTC' };
      const { view } = viewOver(input, TWO_WEEKS, undefined, 'activity');
      const history = buildRanged(input, view.range, { models: filters.models }, { view: 'activity' });
      render(<Activity view={{ ...view, filters, history, onFilter }} />, { wrapper: TipProvider });
      return onFilter;
    }

    it('reads the busiest day, the calendar and the hours in API $', () => {
      renderFiltered({ unit: 'usd' });
      expect(tileTexts()[3]).toEqual(['Busiest day', '$40.00', 'Tue 1 Dec']);
      expect(subtitle('Past 12 months')).toBe('$45.00 since 1 Dec');
      expect(tipOf(card('Past 12 months').querySelectorAll('.year-grid .activity-cell')[364 - 8]!)).toBe('Tue 1 Dec\n$40.00');
      expect(subtitle('When you work')).toBe('average API $ per hour');
      // Over the two Tuesdays of the range.
      expect(tipOf(card('When you work').querySelectorAll('.hours-cells .activity-cell')[24 + 14]!)).toBe('Tue 14:00–15:00\n$20.00 on average');
    });

    it('counts only what a filter keeps', () => {
      renderFiltered({ models: ['claude-haiku-4-5'] });
      expect(tileTexts()[0]).toEqual(['Active days', '1', 'of 15']);
      expect(tileTexts()[3]).toEqual(['Busiest day', '1.00m', 'Tue 8 Dec']);
      expect(subtitle('Past 12 months')).toBe('1.00m tokens since 8 Dec');
    });

    it('offers to clear the filters when nothing matches them', () => {
      const onFilter = renderFiltered({ models: ['claude-sonnet-5-5'] });
      expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
      expect(screen.queryByLabelText('Activity totals')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(onFilter).toHaveBeenCalledWith({ unit: undefined });
    });
  });

  it('says so for a range without usage', () => {
    renderTab(RECORDS, { from: '2025-01-01', kind: 'custom', to: '2025-01-31' });
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByLabelText('Activity totals')).toBeNull();
  });
});
