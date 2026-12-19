import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice, RangeContext } from '@/core/range';
import type { Status, VersionAnswer } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { ViewId } from '@/dashboard/tabs';
import type { UpdateView } from '@/dashboard/useUpdate';

import { DAY_MS } from '@/core/calibration';
import { resolveRange } from '@/core/range';
import { buildSummary } from '@/core/summary';
import { PhoneShell } from '@/dashboard/PhoneShell';
import { TipProvider } from '@/dashboard/Tip';
import { ToastProvider } from '@/dashboard/Toasts';

const NOW = Date.parse('2026-10-19T12:00:00Z');
const ctx: RangeContext = { firstMessage: NOW - 200 * DAY_MS, now: NOW, resets: [], timeZone: 'UTC' };

function summary(status: Status = {}): Summary {
  return { ...buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [], snapshots: [], timeZone: 'UTC' }), plan: 'max5', status };
}

function viewOf(choice: RangeChoice) {
  const onChoose = vi.fn();
  const view: HistoryView = { choice, ctx, loading: false, onChoose, range: resolveRange(choice, ctx) };
  return { onChoose, view };
}

interface Options {
  anonymous?: boolean;
  summary?: Summary;
  tab?: ViewId;
  theme?: 'dark' | 'light';
  update?: UpdateView;
  view?: HistoryView;
}

function renderShell({ anonymous = false, summary: data = summary(), tab = 'overview', theme = 'light', update, view }: Options = {}) {
  const handlers = { onChooseTheme: vi.fn(), onOpenSettings: vi.fn(), onRefresh: vi.fn(), onToggleAnonymous: vi.fn() };
  render(
    <TipProvider>
      <ToastProvider>
        <PhoneShell anonymous={anonymous} busy={false} summary={data} tab={tab} theme={theme} update={update} view={view} {...handlers}>
          <p>Page content</p>
        </PhoneShell>
      </ToastProvider>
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
    renderShell({ tab: 'tokens' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tokens');
    expect(document.querySelector('.phone-meta')!.textContent).toBe('Max · no reading yet');
    expect(screen.getByText('Page content')).toBeTruthy();
  });

  describe('update', () => {
    const view = (extra: Partial<UpdateView> = {}): UpdateView => ({ latest: '0.6.3', noticeShown: true, onCloseNotice: vi.fn(), onOpenDialog: vi.fn(), version: '0.6.2', ...extra });
    const openMenu = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
      return within(await sheet());
    };

    it('shows a card above the page with Not now and Update', () => {
      const update = view();
      renderShell({ update });
      const card = within(screen.getByRole('region', { name: 'Update available' }));
      expect(card.getByText('Version 0.6.3 is out')).toBeTruthy();
      fireEvent.click(card.getByRole('button', { name: 'Update' }));
      expect(update.onOpenDialog).toHaveBeenCalledTimes(1);
      fireEvent.click(card.getByRole('button', { name: 'Not now' }));
      expect(update.onCloseNotice).toHaveBeenCalledTimes(1);
      const main = document.querySelector('.phone-main')!;
      expect(main.firstElementChild!.className).toBe('update-card');
    });

    it('shows no card once it is closed, or when nothing is newer', () => {
      renderShell({ update: view({ noticeShown: false }) });
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
      cleanup();
      renderShell({ update: view({ latest: undefined, noticeShown: false }) });
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
    });

    it('keeps "Update to <version>" in the My dashboard sheet after the card is closed, and opens the dialog from it', async () => {
      const update = view({ noticeShown: false });
      renderShell({ update });
      const dialog = await openMenu();
      fireEvent.click(dialog.getByRole('button', { name: 'Update to 0.6.3' }));
      expect(update.onOpenDialog).toHaveBeenCalledTimes(1);
      await closed();
    });

    it('puts a check button beside the version, which asks npm and says what it found', async () => {
      const onCheck = vi.fn(async () => ({ install: 'npm', version: '0.6.2' }) as VersionAnswer);
      renderShell({ update: view({ canCheck: true, latest: undefined, noticeShown: false, onCheck }) });
      const dialog = await openMenu();
      fireEvent.click(dialog.getByRole('button', { name: 'Check for a new version now' }));
      expect(await screen.findByText('You have the latest version')).toBeTruthy();
      expect(onCheck).toHaveBeenCalledOnce();
    });

    it('has no check button where the install does not check', async () => {
      renderShell({ update: view({ canCheck: false, noticeShown: false }) });
      const dialog = await openMenu();
      expect(dialog.queryByRole('button', { name: 'Check for a new version now' })).toBeNull();
    });

    it('ends the My dashboard sheet with the version, also when nothing is newer', async () => {
      renderShell({ update: view({ latest: undefined, noticeShown: false }) });
      const dialog = await openMenu();
      expect(dialog.getByRole('link', { name: 'Version 0.6.2' }).getAttribute('href')).toContain('/releases/tag/v0.6.2');
      expect(dialog.queryByRole('button', { name: /^Update to/ })).toBeNull();
    });
  });

  it('has the bottom bar: Overview, Tokens, Activity, Weeks and More, the open tab marked', () => {
    renderShell({ tab: 'activity' });
    const links = bar().getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Overview', 'Tokens', 'Activity', 'Weeks']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, null, 'page', null]);
    expect(bar().getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBeNull();
  });

  it('lists the other views in the More sheet, and marks More on one of them', async () => {
    renderShell({ tab: 'plans' });
    const more = bar().getByRole('button', { name: 'More' });
    expect(more.getAttribute('aria-current')).toBe('page');
    fireEvent.click(more);
    const dialog = within(await sheet());
    const links = dialog.getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Summary', 'Browse', '5-hour sessions', 'Plans', 'Calibration', 'Projects', 'Conversations', 'Tools', 'Insights']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, null, null, 'page', null, null, null, null, null]);
    expect(links[0]!.getAttribute('href')).toBe('#/summary');
    expect(links[1]!.getAttribute('href')).toBe('#/browse');
    expect(links[2]!.getAttribute('href')).toBe('#/sessions');
    expect(links[4]!.getAttribute('href')).toBe('#/calibration');
    expect(links[8]!.getAttribute('href')).toBe('#/insights');
  });

  it('titles Browse and marks More on it', () => {
    renderShell({ tab: 'browse' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Browse');
    expect(bar().getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBe('page');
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
    expect(screen.queryByRole('link', { name: 'Tokens' })).toBeNull();
    const tokens = screen.getByRole('link', { name: 'Tokens', hidden: true });
    fireEvent.pointerDown(tokens);
    fireEvent.click(tokens);
    await closed();
    expect(screen.getByRole('link', { name: 'Tokens' })).toBeTruthy();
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
    renderShell({ tab: 'tokens', view });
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

  it('keeps each group\'s range in the bar links of its tabs', () => {
    const { view } = viewOf({ back: 0, kind: 'preset', preset: 'week' });
    renderShell({ tab: 'plans', view: { ...view, picked: { usage: { back: 1, kind: 'preset', preset: '4weeks' } } } });
    expect(bar().getByRole('link', { name: 'Tokens' }).getAttribute('href')).toBe('#/tokens?range=4weeks&back=1');
    expect(bar().getByRole('link', { name: 'Overview' }).getAttribute('href')).toBe('#/overview');
  });
});
