import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { StatusBar } from '@/dashboard/StatusBar';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();

/** Ten days of steady use, so the weekly projection is a trend. */
const records: UsageRecord[] = Array.from({ length: 10 }, (_, i) => ({
  cacheRead: 0,
  cacheWrite1h: 0,
  cacheWrite5m: 0,
  input: 0,
  key: `k${i}`,
  model: 'claude-opus-5-5',
  output: 100_000,
  project: 'p',
  ts: new Date(NOW - (i + 1) * DAY_MS).toISOString(),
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

function renderBar(data: Summary, busy = false) {
  const onRefresh = vi.fn();
  render(<TipProvider><StatusBar busy={busy} onRefresh={onRefresh} summary={data} /></TipProvider>);
  return onRefresh;
}

describe('status bar', () => {
  afterEach(cleanup);

  it('shows the weekly use with its projection and verdict, the 5-hour use, the last reading and Refresh', () => {
    const data = summary();
    const onRefresh = renderBar(data);
    const bar = document.querySelector('.status-bar')!;
    expect(bar.textContent).toContain('Weekly');
    expect(screen.getByRole('img', { name: /^Weekly limit 95% used, projected \d+%$/ })).toBeTruthy();
    expect(bar.querySelector('.status-pill')!.textContent).toBe('Cap likely');
    expect(bar.querySelector('.status-cap-text')!.textContent).toMatch(/^→ \d+%$/);
    expect(bar.textContent).not.toContain('Use under');
    expect(screen.getByRole('img', { name: '5-hour session 10% used' })).toBeTruthy();
    expect(bar.textContent).toMatch(/5-hour.*10%.*resets in 2 h/);
    expect(bar.textContent).toContain('Last reading 1 hour ago');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it('keeps the projection grey when no cap is expected', () => {
    renderBar(summary({ weekly: 33 }));
    const bar = document.querySelector('.status-bar')!;
    expect(bar.querySelector('.status-pill')!.textContent).not.toBe('Cap likely');
    expect(bar.querySelector('.status-cap-text')).toBeNull();
    expect(bar.textContent).toMatch(/→ \d+%/);
  });

  it('reads one decimal, rounded down, from 99% to under 100%, never 100%', () => {
    renderBar(summary({ fiveHour: 99.96, weekly: 99.6 }));
    expect(screen.getByRole('img', { name: /^Weekly limit 99\.6% used/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: '5-hour session 99.9% used' })).toBeTruthy();
    const bar = document.querySelector('.status-bar')!;
    expect(bar.textContent).toContain('99.6%');
    expect(bar.textContent).toContain('99.9%');
  });

  it('leaves out the projection and the verdict without a forecast', () => {
    const data = summary();
    renderBar({ ...data, current: { ...data.current!, forecast: undefined } });
    const bar = document.querySelector('.status-bar')!;
    expect(bar.querySelector('.status-pill')).toBeNull();
    expect(bar.textContent).not.toContain('→');
    expect(screen.getByRole('img', { name: 'Weekly limit 95% used' })).toBeTruthy();
  });

  it('shows the 5-hour reset time on hover', () => {
    renderBar(summary());
    fireEvent.focus(screen.getByText(/^resets in /));
    expect(screen.getByRole('tooltip').textContent).toMatch(/^Resets (today|\w+ \d+ \w+), \d/);
  });

  it('leaves out the 5-hour part without a session', () => {
    renderBar(summary({ fiveHour: null }));
    expect(document.querySelector('.status-bar')!.textContent).not.toContain('5-hour');
    expect(screen.queryByRole('img', { name: /^5-hour/ })).toBeNull();
  });

  it('says there is no reading yet when there is no current week', () => {
    const data = summary();
    renderBar({ ...data, current: undefined, fiveHourSession: undefined });
    expect(screen.getAllByText('No reading yet')).toHaveLength(2);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows the estimate with ≈ when the week has no reading yet', () => {
    const data = summary();
    renderBar({ ...data, current: { ...data.current!, estimatedNow: 40, forecast: undefined, withoutReading: true } });
    expect(document.querySelector('.status-number')!.textContent).toBe('≈ 40%');
    expect(screen.queryByRole('button', { name: 'Why this number is an estimate' })).toBeNull();
  });

  it('adds ≈ and a warning icon to a stale reading', () => {
    renderBar(summary({ ago: 8 * HOUR_MS }));
    expect(document.querySelector('.status-number')!.textContent).toMatch(/^≈ 9\d%$/);
    const warning = screen.getByRole('button', { name: 'Why this number is an estimate' });
    fireEvent.focus(warning);
    expect(screen.getByRole('tooltip').textContent).toContain('Last reading 8 hours ago');
    expect(document.querySelector('.status-bar')!.textContent).toContain('Last reading 8 hours ago');
  });

  it('disables Refresh and spins its icon while a request runs', () => {
    renderBar(summary(), true);
    const refresh = screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    expect(refresh.querySelector('svg')!.classList.contains('spin')).toBe(true);
  });

  it('keeps today\'s tooltip about the endpoint\'s rate limit on Refresh', () => {
    renderBar(summary());
    fireEvent.focus(screen.getByRole('button', { name: 'Refresh' }));
    expect(screen.getByRole('tooltip').textContent).toBe('Imports transcripts and calls the usage endpoint now.\nThe endpoint is rate-limited, so avoid repeated clicks.');
  });
});
