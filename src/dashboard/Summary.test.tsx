import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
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
    expect(screen.getByText('Messages')).toBeTruthy();
  });

  it('says the week has no messages yet, as Overview does', () => {
    renderSummary({ ...summary(), weekHistory: { ...summary().weekHistory, weeks: [] } });
    expect(screen.getByText('No messages this week yet.')).toBeTruthy();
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
