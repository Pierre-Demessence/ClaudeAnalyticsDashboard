import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { Bucket } from '@/dashboard/usageData';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { Activity } from '@/dashboard/Activity';
import { formatUsd } from '@/dashboard/format';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { UpgradeTick, UsageTooltip } from '@/dashboard/UsageChart';

const NOW = Date.now();

/** The tooltip text `el` shows when focused. */
function tipOf(el: Element): string {
  fireEvent.focus(el);
  const text = screen.getByRole('tooltip').textContent ?? '';
  fireEvent.blur(el);
  return text;
}

/** $20 of Opus 5.5 output by default. */
function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(NOW - ago).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

/** The Activity tab over the last 4 weeks. */
function renderTab(records: UsageRecord[], wrapper?: typeof TipProvider) {
  const resetsAt = new Date(NOW + 3 * DAY_MS).toISOString();
  const input: SummaryInput = {
    endpointEnabled: true,
    now: NOW,
    planHistory: [],
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 10 * 60_000).toISOString(), weekly: 42, weeklyResetsAt: resetsAt }],
    timeZone: 'UTC',
  };
  const { summary, view } = viewOver(input, { back: 0, kind: 'preset', preset: '4weeks' });
  return render(<Activity summary={summary} view={view} />, { wrapper });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('activity tab', () => {
  afterEach(cleanup);

  it('switches the chart between days and weeks', () => {
    renderTab([rec(HOUR_MS)]);
    expect(screen.getByRole('heading', { name: 'Daily usage by model' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByRole('heading', { name: 'Weekly usage by model' })).toBeTruthy();
  });

  it('names the busiest hour and gives every cell a tooltip', () => {
    const at = new Date(NOW - DAY_MS);
    at.setUTCHours(14, 30);
    renderTab([rec(NOW - at.getTime()), rec(2 * DAY_MS, { output: 100_000 })], TipProvider);
    const heatmap = card('When you work');
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getUTCDay()];
    expect(heatmap.querySelector('.heatmap-busiest')!.textContent).toBe(`Busiest: ${weekday} 14:00–15:00`);
    // The busiest hour and the scale share the card's foot.
    expect(heatmap.querySelector('.heatmap-foot')!.textContent).toBe(`Busiest: ${weekday} 14:00–15:00lessmore`);
    const cells = heatmap.querySelectorAll('.heatmap-cells .heat-cell');
    expect(cells).toHaveLength(7 * 24);
    expect(tipOf(cells[0]!)).toMatch(/^Mon 00:00 · .+ per day on average$/);
  });

  it('names the upgrade mark in the chart legend only when a day has an upgrade', () => {
    renderTab([rec(3 * DAY_MS, { version: '2.1.300' }), rec(DAY_MS, { version: '2.1.325' })]);
    expect(within(card('Daily usage by model')).getByText('Claude Code upgrade')).toBeTruthy();
  });

  it('has no upgrade legend without an upgrade', () => {
    renderTab([rec(DAY_MS, { version: '2.1.300' })]);
    expect(within(card('Daily usage by model')).queryByText('Claude Code upgrade')).toBeNull();
  });
});

describe('usage tooltip', () => {
  afterEach(cleanup);

  const bucket: Bucket = { bucket: '2026-10-01', label: '1 Oct', total: 6, upgrade: '2.1.287', values: { haiku: 1, opus: 3, sonnet: 2 } };
  const payload = [{ payload: bucket }] as never;

  it('lists families bottom to top, then the total and the upgrade', () => {
    render(<UsageTooltip active format={formatUsd} payload={payload} />);
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['Opus$3.00', 'Sonnet$2.00', 'Haiku$1.00', 'Total$6.00']);
    expect(screen.getByText('Claude Code 2.1.287')).toBeTruthy();
  });
});

describe('upgrade tick', () => {
  afterEach(cleanup);

  it('draws a short tick under the x-axis at the day, not a line across the plot', () => {
    // Recharts hands the shape the reference line's ends, from the plot's top to its bottom (the axis).
    const { container } = render(<svg><UpgradeTick x1={120} x2={120} y1={8} y2={250} /></svg>);
    const tick = container.querySelector('line')!;
    expect([tick.getAttribute('x1'), tick.getAttribute('x2')]).toEqual(['120', '120']);
    expect(Number(tick.getAttribute('y1'))).toBe(250);
    expect(Number(tick.getAttribute('y2'))).toBeGreaterThan(250);
    expect(Number(tick.getAttribute('y2'))).toBeLessThanOrEqual(257);
  });
});

describe('activity tab over a range', () => {
  afterEach(cleanup);

  const input = (records: UsageRecord[]) => ({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC' });
  const renderOver = (records: UsageRecord[], choice: Parameters<typeof viewOver>[1]) => {
    const { summary: data, view } = viewOver(input(records), choice);
    return render(<TipProvider><Activity summary={data} view={view} /></TipProvider>);
  };

  it('keeps a bar per day for a short range, and names the unit in the card', () => {
    renderOver([rec(5 * DAY_MS), rec(40 * DAY_MS)], { back: 0, kind: 'preset', preset: '4weeks' });
    expect(screen.getByRole('heading', { name: 'Daily usage by model' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Day' })).toBeTruthy();
    expect(card('Daily usage by model').querySelector('.card-subtitle')!.textContent).toBe('API-equivalent dollars');
  });

  it('offers only weekly windows beyond 62 days', () => {
    renderOver([rec(5 * DAY_MS), rec(100 * DAY_MS)], { back: 0, kind: 'preset', preset: '12months' });
    expect(screen.getByRole('heading', { name: 'Weekly usage by model' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Day' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('says so for a range without usage', () => {
    renderOver([rec(5 * DAY_MS)], { from: '2025-01-01', kind: 'custom', to: '2025-01-31' });
    expect(within(card('Daily usage by model')).getByText('No usage in this range.')).toBeTruthy();
    expect(within(card('When you work')).getByText('No usage in this range.')).toBeTruthy();
  });

  it('shows the 5-hour sessions of the range under the heatmap', () => {
    renderOver([rec(5 * DAY_MS)], { back: 0, kind: 'preset', preset: '4weeks' });
    expect(screen.getByRole('heading', { name: '5-hour sessions' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Session list' })).toBeTruthy();
  });
});
