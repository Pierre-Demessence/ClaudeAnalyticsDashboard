import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { WeekRow } from '@/core/weekHistory';

import { DAY_MS } from '@/core/calibration';
import { ThisWeekCard } from '@/dashboard/ThisWeekCard';
import { TipProvider } from '@/dashboard/Tip';

const row: WeekRow = {
  blockedSessions: 1,
  cappedSessions: 1,
  cost: 500,
  days: [],
  end: new Date(Date.now() + 3 * DAY_MS).toISOString(),
  inProgress: true,
  messages: 8775,
  projectCount: 6,
  sessions: 8,
  source: 'reading',
  start: new Date(Date.now() - 4 * DAY_MS).toISOString(),
  projects: [
    { name: '.agents', cost: 206, path: '/a' },
    { name: 'SteamTCG', cost: 175, path: '/b' },
    { name: 'Cool3DThing', cost: 45, path: '/c' },
    { name: 'ClaudeCodeAnalytics', cost: 38, path: '/d' },
    { name: 'Fifth', cost: 10, path: '/e' },
  ],
};

const tile = (label: string) => screen.getByText(label).closest('.tile')!;

describe('thisWeekCard', () => {
  afterEach(cleanup);

  it('shows the week\'s API value, sessions with the blocked count, messages and active time', () => {
    render(<ThisWeekCard activeMs={(21 * 60 + 40) * 60_000} row={row} />, { wrapper: TipProvider });
    expect(tile('API value').textContent).toContain('$500');
    expect(tile('Sessions').textContent).toContain('8');
    expect(tile('Sessions').textContent).toContain('1 blocked');
    expect(tile('Messages').textContent).toContain('8,775');
    expect(tile('Active time').textContent).toContain('21 h 40 min');
    expect(screen.getByRole('heading', { name: 'This week' }).parentElement!.textContent).toContain('since');
  });

  it('lists the four costliest projects with their cost', () => {
    render(<ThisWeekCard activeMs={0} row={row} />, { wrapper: TipProvider });
    const items = screen.getAllByRole('listitem').map(li => li.textContent);
    expect(items).toEqual(['.agents$206', 'SteamTCG$175', 'Cool3DThing$45', 'ClaudeCodeAnalytics$38']);
  });

  it('leaves out the blocked count and the active time when there are none to show', () => {
    render(<ThisWeekCard row={{ ...row, blockedSessions: 0 }} />, { wrapper: TipProvider });
    expect(tile('Sessions').textContent).not.toContain('blocked');
    expect(screen.queryByText('Active time')).toBeNull();
  });

  it('says so when the week has no messages yet, or no row', () => {
    render(<ThisWeekCard row={{ ...row, messages: 0 }} />, { wrapper: TipProvider });
    expect(screen.getByText('No messages this week yet.')).toBeTruthy();
    cleanup();
    render(<ThisWeekCard />, { wrapper: TipProvider });
    expect(screen.getByText('No messages this week yet.')).toBeTruthy();
  });
});
