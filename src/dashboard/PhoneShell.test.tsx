import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice, RangeContext } from '@/core/range';
import type { Status } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { TabId } from '@/dashboard/tabs';

import { DAY_MS } from '@/core/calibration';
import { resolveRange } from '@/core/range';
import { buildSummary } from '@/core/summary';
import { PhoneShell } from '@/dashboard/PhoneShell';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.parse('2026-10-19T12:00:00Z');
const ctx: RangeContext = { firstMessage: NOW - 200 * DAY_MS, now: NOW, resets: [], timeZone: 'UTC' };

function summary(status: Status = {}): Summary {
  return { ...buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [], snapshots: [], timeZone: 'UTC' }), plan: 'max5', status };
}

function viewOf(choice: RangeChoice) {
  const onChoose = vi.fn();
  const view: HistoryView = { choice, ctx, history: {} as HistoryView['history'], loading: false, onChoose, pending: false, range: resolveRange(choice, ctx) };
  return { onChoose, view };
}

interface Options {
  anonymous?: boolean;
  summary?: Summary;
  tab?: TabId;
  theme?: 'dark' | 'light';
  view?: HistoryView;
}

function renderShell({ anonymous = false, summary: data = summary(), tab = 'overview', theme = 'light', view }: Options = {}) {
  const handlers = { onChooseTheme: vi.fn(), onOpenSettings: vi.fn(), onRefresh: vi.fn(), onToggleAnonymous: vi.fn() };
  render(
    <TipProvider>
      <PhoneShell anonymous={anonymous} busy={false} summary={data} tab={tab} theme={theme} view={view} {...handlers}>
        <p>Page content</p>
      </PhoneShell>
    </TipProvider>,
  );
  return handlers;
}

const bar = () => within(screen.getByRole('navigation', { name: 'Sections' }));
const sheet = () => screen.findByRole('dialog');
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

describe('phone shell', () => {
  afterEach(cleanup);

  it('shows the open tab as a large title, with the plan and last reading above it, and the page below', () => {
    renderShell({ tab: 'costs' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Costs');
    expect(document.querySelector('.phone-meta')!.textContent).toBe('Max · no reading yet');
    expect(screen.getByText('Page content')).toBeTruthy();
  });

  it('has the bottom bar: Overview, Activity, Costs, Weeks and More, the open tab marked', () => {
    renderShell({ tab: 'activity' });
    const links = bar().getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Overview', 'Activity', 'Costs', 'Weeks']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, 'page', null, null]);
    expect(bar().getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBeNull();
  });

  it('lists Tokens, Plans and Calibration in the More sheet, and marks More on one of them', async () => {
    renderShell({ tab: 'plans' });
    const more = bar().getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBe('page');
    fireEvent.click(more);
    const dialog = within(await sheet());
    const links = dialog.getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Tokens', 'Plans', 'Calibration']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, 'page', null]);
    expect(links[2]!.getAttribute('href')).toBe('#/calibration');
  });

  it('closes a sheet on Escape, a tap on the scrim, and a tap on its own button', async () => {
    renderShell();
    const more = bar().getByRole('button', { name: 'More' });
    fireEvent.click(more);
    await sheet();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await closed();

    fireEvent.click(more);
    await sheet();
    fireEvent.pointerDown(document.querySelector('.sheet-backdrop')!);
    fireEvent.click(document.querySelector('.sheet-backdrop')!);
    await closed();

    fireEvent.click(more);
    await sheet();
    fireEvent.pointerDown(more);
    fireEvent.click(more);
    await closed();
  });

  it('opens a tab from the bar while a sheet is open, and closes the sheet', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    await sheet();
    // The bar stays under the scrim for a tap but is hidden from screen readers while the sheet is open.
    expect(screen.queryByRole('link', { name: 'Costs' })).toBeNull();
    const costs = screen.getByRole('link', { name: 'Costs', hidden: true });
    fireEvent.pointerDown(costs);
    fireEvent.click(costs);
    await closed();
    expect(screen.getByRole('link', { name: 'Costs' })).toBeTruthy();
  });

  it('opens My dashboard with the plan and the collector, Hide names, Theme and Settings', async () => {
    const { onChooseTheme, onOpenSettings, onToggleAnonymous } = renderShell({ summary: summary({ lastRunAt: new Date(NOW).toISOString() }), theme: 'dark' });
    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    const dialog = within(await sheet());
    expect(dialog.getByText('Max plan')).toBeTruthy();
    expect(dialog.getByText(/^Collector OK · ran/)).toBeTruthy();
    expect(dialog.getByRole('switch', { name: /Hide names/ }).getAttribute('aria-checked')).toBe('false');
    expect(dialog.getByRole('button', { name: /Theme/ }).textContent).toBe('ThemeDark');

    fireEvent.click(dialog.getByRole('button', { name: /Theme/ }));
    expect(onChooseTheme).toHaveBeenCalledWith('light');
    await closed();

    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    fireEvent.click(within(await sheet()).getByRole('switch', { name: /Hide names/ }));
    expect(onToggleAnonymous).toHaveBeenCalledOnce();
    await closed();

    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    fireEvent.click(within(await sheet()).getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    await closed();
  });

  it('says the last run failed, with a red dot', async () => {
    renderShell({ summary: summary({ lastError: 'EACCES' }) });
    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    const dialog = await sheet();
    expect(dialog.textContent).toContain('Last run failed');
    expect(dialog.querySelector('.status-dot.bad')).toBeTruthy();
  });

  it('refreshes from the header', () => {
    const { onRefresh } = renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it('has no range button on a tab without a range', () => {
    renderShell({ tab: 'plans' });
    expect(document.querySelector('.phone-range')).toBeNull();
  });

  it('shows the range on a history tab and picks another in the range sheet, with a check on the current one', async () => {
    const { onChoose, view } = viewOf({ back: 0, kind: 'preset', preset: '4weeks' });
    renderShell({ tab: 'costs', view });
    const button = screen.getByRole('button', { name: 'Last 4 weeks' });
    expect(screen.getByRole('button', { name: 'Previous period' })).toBeTruthy();
    fireEvent.click(button);
    const dialog = within(await sheet());
    expect(dialog.getAllByRole('button').map(item => item.textContent)).toEqual(['This week', 'Last 4 weeks', 'Last 3 months', 'Last 12 months', 'All time', 'Custom']);
    expect(dialog.getByRole('button', { name: 'Last 4 weeks' }).getAttribute('aria-current')).toBe('true');
    expect(dialog.getByRole('button', { name: 'Last 4 weeks' }).querySelector('svg')).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'This week' }).getAttribute('aria-current')).toBeNull();

    fireEvent.click(dialog.getByRole('button', { name: 'Last 3 months' }));
    expect(onChoose).toHaveBeenCalledWith({ back: 0, kind: 'preset', preset: '3months' });
    await closed();
  });

  it('turns the range into days with Custom, and shows the date fields', async () => {
    const { onChoose, view } = viewOf({ back: 0, kind: 'preset', preset: 'week' });
    renderShell({ tab: 'weeks', view });
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    fireEvent.click(within(await sheet()).getByRole('button', { name: 'Custom' }));
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: 'custom' }));
    await closed();
    cleanup();
    const custom = viewOf({ from: '2026-10-01', kind: 'custom', to: '2026-10-10' });
    renderShell({ tab: 'weeks', view: custom.view });
    expect(screen.getByRole('button', { name: 'Custom' })).toBeTruthy();
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-10-01');
  });

  it('keeps the range in the bar links of the history tabs', () => {
    const { view } = viewOf({ back: 0, kind: 'preset', preset: 'week' });
    renderShell({ tab: 'plans', view: { ...view, picked: { back: 1, kind: 'preset', preset: '4weeks' } } });
    expect(bar().getByRole('link', { name: 'Costs' }).getAttribute('href')).toBe('#/costs?range=4weeks&back=1');
    expect(bar().getByRole('link', { name: 'Overview' }).getAttribute('href')).toBe('#/overview');
  });
});
