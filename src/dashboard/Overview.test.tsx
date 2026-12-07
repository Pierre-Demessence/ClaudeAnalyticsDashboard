import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { CurrentWeek, FiveHourSession } from '@/core/summary';
import type { WeekRow } from '@/core/weekHistory';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { anonymizeSummary } from '@/dashboard/anonymize';
import { Overview } from '@/dashboard/Overview';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();
const RESETS = new Date(NOW + 3 * DAY_MS).toISOString();

/** A summary with a current week built from `current`; `null` for none. */
function summary(current: Partial<CurrentWeek> | null = {}, extra: Partial<Summary> = {}): Summary {
  const base = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [], snapshots: [], timeZone: 'UTC' });
  return {
    ...base,
    status: { endpointResult: 'ok' },
    current: current
      ? {
          activeMs: 0,
          forecast: { high: 70, low: 50, median: 60, method: 'calibrated' },
          pacing: { from: NOW - 4 * DAY_MS, points: [{ at: NOW - 4 * DAY_MS, percent: 0 }, { at: NOW - HOUR_MS, percent: 40 }], to: NOW + 3 * DAY_MS },
          readAt: new Date(NOW - HOUR_MS).toISOString(),
          resetsAt: RESETS,
          source: 'endpoint',
          weekly: 40,
          ...current,
        }
      : undefined,
    ...extra,
  };
}

const weeklyCard = () => screen.getByRole('heading', { name: 'Weekly limit' }).closest('section')!;
/** The used % as the meter prints it (jsdom has no layout, so it sits above the bar; the off-screen copies used to measure labels are skipped). */
const usedLabel = () => weeklyCard().querySelector('.meter-outside, .meter-fill')!.textContent;
const sessionCard = () => screen.getByRole('heading', { name: '5-hour session' }).closest('section')!;

describe('overview', () => {
  // Testing Library only cleans up automatically with Vitest globals, which this project does not use.
  afterEach(cleanup);

  it('shows the used % big in a tile tinted by the verdict, and again on the meter', () => {
    render(<Overview summary={summary()} />);
    const status = within(weeklyCard()).getByText('Used').closest('.tile')!;
    expect(status.className).toContain('tile-good');
    expect(status.querySelector('.tile-value')!.textContent).toBe('40%');
    expect(status.querySelector('.tile-foot')!.textContent).toBe('On track · lasts the window');
    expect(usedLabel()).toBe('used 40%');
    expect(weeklyCard().querySelector('.limit-advice')).toBeNull();
  });

  it('marks an estimated used % in its tile', () => {
    render(<Overview summary={summary({ estimatedNow: 64, readAt: new Date(NOW - 2 * DAY_MS).toISOString() })} />);
    expect(within(weeklyCard()).getByText('Used').closest('.tile')!.querySelector('.tile-value')!.textContent).toBe('≈ 64%');
  });

  it('shows when the next reset is, in a tile of its own', () => {
    render(<Overview summary={summary()} />);
    const resets = within(weeklyCard()).getByText('Resets').closest('.tile')!;
    expect(resets.textContent).toContain('in 3 d');
  });

  it('marks a tight week and an expected cap', () => {
    render(<Overview summary={summary({ forecast: { high: 99, low: 80, median: 90, method: 'calibrated' } })} />);
    expect(within(weeklyCard()).getByText('Tight').closest('.tile')!.className).toContain('tile-tight');
    cleanup();
    render(<Overview summary={summary({ forecast: { capAt: NOW + DAY_MS, high: 140, low: 110, median: 120, method: 'calibrated' }, pacing: { from: NOW - 4 * DAY_MS, points: [], roomPerDay: 22, to: NOW + 3 * DAY_MS, usedPerDay: 31 } })} />);
    const status = within(weeklyCard()).getByText('Cap likely').closest('.tile')!;
    expect(status.className).toContain('tile-cap');
    expect(status.textContent).toContain('around');
    const advice = weeklyCard().querySelector('.limit-advice')!;
    expect(advice.querySelector('strong')!.textContent).toBe('Use under 22% a day');
    expect(advice.textContent).toContain('to last until the reset. So far: 31% a day.');
  });

  it('gives a 5-hour window expected to hit its limit a line of advice, and none once it is reached', () => {
    const window = (percent: number): FiveHourSession => ({ forecast: { high: 140, low: 110, median: 120, method: 'calibrated' }, percent, readAt: new Date(NOW - HOUR_MS).toISOString(), resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() });
    render(<Overview summary={summary({}, { fiveHourSession: window(60) })} />);
    expect(within(sessionCard()).getByText('Slow down or switch to a lighter model.')).toBeTruthy();
    cleanup();
    render(<Overview summary={summary({}, { fiveHourSession: window(100) })} />);
    const reached = within(sessionCard()).getByText('Used').closest('.tile')!;
    expect(reached.querySelector('.tile-value')!.textContent).toBe('100%');
    expect(reached.querySelector('.tile-foot')!.textContent).toBe('Limit reached');
    expect(sessionCard().querySelector('.limit-advice')).toBeNull();
  });

  it('says there is not enough history when there is no projection', () => {
    render(<Overview summary={summary({ forecast: undefined })} />);
    expect(within(weeklyCard()).getByText('Not enough history').closest('.tile')!.className).not.toMatch(/tile-(good|tight|cap)/);
    expect(weeklyCard().querySelector('.limit-advice')!.textContent).toContain('The first projection comes after a few readings.');
  });

  it('marks a stale estimate on the meter and explains it on demand', () => {
    render(<Overview summary={summary({ estimatedNow: 64, readAt: new Date(NOW - 2 * DAY_MS).toISOString() }, { status: { endpointResult: 'expired' } })} />);
    expect(usedLabel()).toBe('used ≈ 64%');
    const button = screen.getByRole('button', { name: 'Why this number is an estimate' });
    expect(screen.queryByText(/Last reading 2 days ago/)).toBeNull();
    fireEvent.click(button);
    expect(screen.getByText(/Last reading 2 days ago/).closest('.popover')!.textContent).toContain('token expired');
  });

  it('keeps the explanation open when a hover or focus is followed by a click or tap', () => {
    render(<Overview summary={summary({ estimatedNow: 64, readAt: new Date(NOW - 2 * DAY_MS).toISOString() })} />);
    const button = screen.getByRole('button', { name: 'Why this number is an estimate' });
    fireEvent.mouseEnter(button);
    fireEvent.focus(button);
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows a new week without a reading as a plain 0 %', () => {
    render(<Overview summary={summary({ weekly: 0, withoutReading: true })} />);
    expect(usedLabel()).toBe('used 0%');
    expect(screen.queryByRole('button', { name: 'Why this number is an estimate' })).toBeNull();
  });

  it('says there is not enough history without a current week', () => {
    render(<Overview summary={summary(null)} />);
    expect(screen.getByText('Not enough history yet.')).toBeTruthy();
    expect(weeklyCard().querySelector('.tile')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Budget pacing this week' })).toBeNull();
  });

  it('points to the endpoint setting when there is no history and the endpoint is off', () => {
    render(<Overview summary={summary(null, { endpointEnabled: false })} />);
    expect(weeklyCard().textContent).toContain('turn on the usage endpoint in Settings');
    expect(weeklyCard().textContent).not.toContain('every 15 minutes');
  });

  it('says no 5-hour session is in progress', () => {
    render(<Overview summary={summary()} />);
    expect(screen.getByText('No session in progress.')).toBeTruthy();
  });

  it('leaves out the 5-hour card on an account without that limit, and says so on the weekly card', () => {
    render(<Overview summary={summary({}, { noFiveHourLimit: true })} />);
    expect(screen.queryByRole('heading', { name: '5-hour session' })).toBeNull();
    expect(within(weeklyCard()).getByText('No 5-hour limit on Ultra')).toBeTruthy();
    cleanup();
    render(<Overview summary={summary(null, { noFiveHourLimit: true })} />);
    expect(screen.queryByRole('heading', { name: '5-hour session' })).toBeNull();
    expect(within(weeklyCard()).getByText('No 5-hour limit on Ultra')).toBeTruthy();
  });

  it('shows the 5-hour session with its own verdict', () => {
    const fiveHourSession: FiveHourSession = {
      forecast: { high: 60, low: 40, median: 50, method: 'calibrated' },
      percent: 30,
      readAt: new Date(NOW - HOUR_MS).toISOString(),
      resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString(),
    };
    render(<Overview summary={summary({}, { fiveHourSession })} />);
    const status = within(sessionCard()).getByText('On track').closest('.tile')!;
    expect(status.className).toContain('tile-good');
    expect(status.textContent).toContain('lasts the window');
  });

  it('shows the active use left in a tile of each card, only when known', () => {
    const fiveHourSession: FiveHourSession = { activeLeftMs: 50 * 60_000, percent: 30, readAt: new Date(NOW - HOUR_MS).toISOString(), resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() };
    render(<Overview summary={summary({ activeLeftMs: 3.5 * HOUR_MS }, { fiveHourSession })} />);
    expect(within(weeklyCard()).getByText('Use left').closest('.use-left-main')!.textContent).toContain('≈ 3 h 30 min');
    expect(within(sessionCard()).getByText('Use left').closest('.use-left-main')!.textContent).toContain('≈ 50 min');
    cleanup();
    render(<Overview summary={summary()} />);
    expect(screen.queryByText('Use left')).toBeNull();
  });

  it('shows the active use left per model family on each card', () => {
    const fiveHourSession: FiveHourSession = { activeLeftByFamily: [{ family: 'haiku', ms: 90 * 60_000 }], percent: 30, readAt: new Date(NOW - HOUR_MS).toISOString(), resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() };
    render(<Overview summary={summary({ activeLeftByFamily: [{ family: 'opus', ms: 2 * HOUR_MS }, { family: 'sonnet', ms: 5 * HOUR_MS }] }, { fiveHourSession })} />, { wrapper: TipProvider });
    expect(weeklyCard().textContent).toContain('Sonnet');
    expect(weeklyCard().textContent).toContain('5 h 0 min');
    expect(weeklyCard().textContent).toContain('2 h 0 min');
    expect(screen.getByRole('heading', { name: '5-hour session' }).closest('section')!.textContent).toContain('1 h 30 min');
  });

  it('shows the 5-hour session even without a current week', () => {
    const fiveHourSession: FiveHourSession = { percent: 30, readAt: new Date(NOW - HOUR_MS).toISOString(), resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() };
    render(<Overview summary={summary(null, { fiveHourSession })} />);
    expect(screen.queryByText('No session in progress.')).toBeNull();
    expect(screen.getByRole('heading', { name: '5-hour session' }).closest('section')!.textContent).toContain('30%');
  });

  it('shows the daily room left and the pace so far in the pacing chart', () => {
    render(<Overview summary={summary({ pacing: { from: NOW - 4 * DAY_MS, points: [], roomPerDay: 46.8, to: NOW + 3 * DAY_MS, usedPerDay: 31 } })} />);
    const room = screen.getByText(/Room left:/);
    expect(room.textContent).toContain('46% a day');
    expect(room.textContent).toContain('so far 31% a day');
    expect(screen.queryByRole('button', { name: 'About room left' })).toBeNull();
  });

  it('moves the actual label above the limit line when that line would cross it', () => {
    render(<Overview summary={summary({ weekly: 95 })} />);
    const label = screen.getByText('actual 95%');
    expect(Number(label.getAttribute('y'))).toBeLessThan(Number(document.querySelector('.pacing-limit')!.getAttribute('y1')));
    cleanup();
    render(<Overview summary={summary()} />);
    expect(Number(screen.getByText('actual 40%').getAttribute('y'))).toBeLessThan(Number(document.querySelector('.pacing-dot')!.getAttribute('cy')));
  });

  it('hides the room left without a room per day, and at 100% or more', () => {
    render(<Overview summary={summary()} />);
    expect(screen.queryByText(/Room left/)).toBeNull();
    expect(screen.getByRole('img', { name: /Weekly usage so far/ })).toBeTruthy();
    cleanup();
    render(<Overview summary={summary({ pacing: { from: NOW - 4 * DAY_MS, points: [], roomPerDay: 10, to: NOW + 3 * DAY_MS }, weekly: 100 })} />);
    expect(screen.queryByText(/Room left/)).toBeNull();
  });

  describe('the week in progress', () => {
    const row: WeekRow = {
      blockedSessions: 0,
      cappedSessions: 0,
      cost: 120,
      days: [],
      end: RESETS,
      inProgress: true,
      messages: 300,
      projectCount: 1,
      projects: [{ name: 'SecretProject', cost: 120, path: '/work/secret' }],
      sessions: 3,
      source: 'reading',
      start: new Date(NOW - 4 * DAY_MS).toISOString(),
    };
    const withWeek = () => {
      const base = summary({ activeMs: 90 * 60_000 });
      return { ...base, weekHistory: { stats: { blocked: 0, hit: 0 }, weeks: [row] } };
    };

    it('sits beside the two limit cards, from the in-progress row and the active time', () => {
      render(<Overview summary={withWeek()} />, { wrapper: TipProvider });
      const card = screen.getByRole('heading', { name: 'This week' }).closest('section')!;
      expect(card.parentElement).toBe(weeklyCard().parentElement);
      expect(within(card).getByText('API value').closest('.tile')!.textContent).toContain('$120');
      expect(within(card).getByText('Active time').closest('.tile')!.textContent).toContain('1 h 30 min');
      expect(card.textContent).toContain('SecretProject');
    });

    it('shows no names with Hide names on', () => {
      render(<Overview summary={anonymizeSummary(withWeek())} />, { wrapper: TipProvider });
      expect(document.body.textContent).not.toContain('SecretProject');
      expect(screen.getByText('Project 1')).toBeTruthy();
    });

    it('says so when the week has no messages yet', () => {
      render(<Overview summary={summary()} />, { wrapper: TipProvider });
      expect(screen.getByText('No messages this week yet.')).toBeTruthy();
    });
  });

  it('names the meter parts in a legend row on a phone, and not beside the bar', () => {
    render(<Overview phone summary={summary()} />);
    expect([...weeklyCard().querySelectorAll('.meter-legend li')].map(li => li.textContent)).toEqual(['used 40%', 'projected 60% (likely 50–70%)']);
    cleanup();
    render(<Overview summary={summary()} />);
    expect(weeklyCard().querySelector('.meter-legend')).toBeNull();
  });

  describe('the model cap', () => {
    const readAt = new Date(NOW - HOUR_MS).toISOString();

    it('shows a row under the weekly meter, with the cap used and its size', () => {
      render(<Overview summary={summary({ modelCaps: { caps: [{ allowance: 50, model: 'Fable', percent: 6.4 }], readAt } })} />);
      const card = weeklyCard();
      const row = card.querySelector('.model-cap')!;
      expect(row.textContent).toContain('Fable cap');
      expect(within(card).getByRole('img', { name: 'Fable cap 6% used' })).toBeTruthy();
      expect(row.querySelector('.model-cap-percent')!.textContent).toBe('6%');
      expect(row.querySelector<HTMLElement>('.model-cap-fill')!.style.width).toBe('6.4%');
      expect(row.querySelector<HTMLElement>('.model-cap-fill')!.style.background).toBe('var(--series-4)');
      expect(within(card).getByText('Fable can use up to 50% of your week')).toBeTruthy();
      expect(card.querySelector('.meter')!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(sessionCard().querySelector('.model-cap')).toBeNull();
    });

    it('leaves out the size text without an allowance', () => {
      render(<Overview summary={summary({ modelCaps: { caps: [{ model: 'Fable', percent: 6 }], readAt } })} />);
      expect(weeklyCard().querySelector('.model-cap-percent')!.textContent).toBe('6%');
      expect(weeklyCard().querySelector('.model-cap-note')).toBeNull();
    });

    it('draws one row for each cap', () => {
      render(<Overview summary={summary({ modelCaps: { caps: [{ allowance: 50, model: 'Fable', percent: 6 }, { allowance: 30, model: 'Opus', percent: 40 }], readAt } })} />);
      expect(weeklyCard().querySelectorAll('.model-cap')).toHaveLength(2);
    });

    it('draws the bar of a model with no series in the Other color', () => {
      render(<Overview summary={summary({ modelCaps: { caps: [{ allowance: 20, model: 'Mystery', percent: 10 }], readAt } })} />);
      expect(weeklyCard().querySelector<HTMLElement>('.model-cap-fill')!.style.background).toBe('var(--series-5)');
    });

    it('leaves the card unchanged without a cap', () => {
      render(<Overview summary={summary()} />);
      expect(weeklyCard().querySelector('.model-caps')).toBeNull();
    });
  });

  it('leaves the model ratios to the Tokens tab', () => {
    render(<Overview summary={summary()} />);
    expect(screen.queryByText(/In your usage/)).toBeNull();
  });
});
