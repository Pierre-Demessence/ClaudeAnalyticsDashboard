import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice, RangeContext } from '@/core/range';
import type { Status, VersionAnswer } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { PickedRanges, ViewId } from '@/dashboard/tabs';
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
  picked?: PickedRanges;
  summary?: Summary;
  tab?: ViewId;
  theme?: 'dark' | 'light';
  update?: UpdateView;
  view?: HistoryView;
}

function renderShell({ anonymous = false, picked, summary: data = summary(), tab = 'overview', theme = 'light', update, view }: Options = {}) {
  const handlers = { onChooseTheme: vi.fn(), onOpenSettings: vi.fn(), onRefresh: vi.fn(), onShare: vi.fn(), onToggleAnonymous: vi.fn() };
  const shell = (shownTab: ViewId, shownView?: HistoryView) => (
    <TipProvider>
      <ToastProvider>
        <PhoneShell anonymous={anonymous} busy={false} picked={picked} summary={data} tab={shownTab} theme={theme} update={update} view={shownView} {...handlers}>
          <p>Page content</p>
        </PhoneShell>
      </ToastProvider>
    </TipProvider>
  );
  const { rerender } = render(shell(tab, view));
  /** The same shell on another view, as after Back. */
  const goTo = (nextTab: ViewId, nextView?: HistoryView) => rerender(shell(nextTab, nextView));
  return { ...handlers, goTo };
}

const bar = () => within(screen.getByRole('navigation', { name: 'Sections' }));
const sheet = () => screen.findByRole('dialog');
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

describe('phone shell', () => {
  afterEach(cleanup);

  it('shows the open view as a large title, with the plan and last reading above it, and the page below', () => {
    renderShell({ tab: 'summary' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary');
    expect(document.querySelector('.phone-meta')!.textContent).toBe('Max · no reading yet');
    expect(document.querySelector('.phone-back')).toBeNull();
    expect(screen.getByText('Page content')).toBeTruthy();
  });

  it.each(['summary', 'conversations', 'browse'] as const)('shows the plan and last reading above the title of %s, with no way back', (tab) => {
    renderShell({ tab });
    expect(document.querySelector('.phone-meta')!.textContent).toBe('Max · no reading yet');
    expect(document.querySelector('.phone-back')).toBeNull();
  });

  it.each(['overview', 'weeks', 'sessions', 'plans', 'calibration', 'tokens', 'activity', 'projects', 'tools', 'insights'] as const)('shows a Browse link with a chevron above the title of %s, and no plan line', (tab) => {
    renderShell({ tab });
    const back = document.querySelector<HTMLAnchorElement>('.phone-back')!;
    expect(back.textContent).toBe('Browse');
    expect(back.getAttribute('href')).toBe('#/browse');
    expect(back.querySelector('svg')).toBeTruthy();
    expect(document.querySelector('.phone-meta')).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'My dashboard' })).toBeTruthy();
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

  it('has a bottom bar of Summary, Conversations and Browse, and no More', () => {
    renderShell({ tab: 'conversations' });
    const links = bar().getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Summary', 'Conversations', 'Browse']);
    expect(links.map(link => link.getAttribute('href'))).toEqual(['#/summary', '#/conversations', '#/browse']);
    expect(bar().queryByRole('button')).toBeNull();
  });

  it.each([
    ['summary', 0],
    ['conversations', 1],
    ['browse', 2],
  ] as const)('highlights its own bar item on %s', (tab, index) => {
    renderShell({ tab });
    const links = bar().getAllByRole('link');
    expect(links.map(link => link.hasAttribute('data-on'))).toEqual([0, 1, 2].map(i => i === index));
    expect(links[index]!.getAttribute('aria-current')).toBe('page');
  });

  it.each(['overview', 'weeks', 'sessions', 'plans', 'calibration', 'tokens', 'activity', 'projects', 'tools', 'insights'] as const)('highlights Browse on %s', (tab) => {
    renderShell({ tab });
    const links = bar().getAllByRole('link');
    expect(links.map(link => link.hasAttribute('data-on'))).toEqual([false, false, true]);
  });

  it('closes a sheet on Escape, and a tap on the scrim', async () => {
    renderShell();
    const menu = screen.getByRole('button', { name: 'My dashboard' });
    fireEvent.click(menu);
    await sheet();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await closed();

    fireEvent.click(menu);
    await sheet();
    fireEvent.pointerDown(document.querySelector('.sheet-backdrop')!);
    fireEvent.click(document.querySelector('.sheet-backdrop')!);
    await closed();
  });

  it('starts a page opened from a scrolled Browse at its top, and leaves Back to Browse as it was', () => {
    const page = document.documentElement;
    Object.defineProperty(page, 'scrollTop', { configurable: true, value: 60, writable: true });
    const { goTo } = renderShell({ tab: 'browse' });
    expect(page.scrollTop).toBe(60);
    goTo('achievements');
    expect(page.scrollTop).toBe(0);
    page.scrollTop = 60;
    goTo('browse');
    expect(page.scrollTop).toBe(60);
    delete (page as { scrollTop?: number }).scrollTop;
  });

  it('opens a tab from the bar while a sheet is open, and closes the sheet', async () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
    await sheet();
    // The bar stays under the scrim for a tap but is hidden from screen readers while the sheet is open.
    expect(screen.queryByRole('link', { name: 'Conversations' })).toBeNull();
    const conversations = screen.getByRole('link', { name: 'Conversations', hidden: true });
    fireEvent.pointerDown(conversations);
    fireEvent.click(conversations);
    await closed();
    expect(screen.getByRole('link', { name: 'Conversations' })).toBeTruthy();
  });

  it('opens My dashboard with the plan and the collector, Share, Hide names, Theme and Settings', async () => {
    const { onChooseTheme, onOpenSettings, onShare, onToggleAnonymous } = renderShell({ summary: summary({ lastRunAt: new Date(NOW).toISOString() }), theme: 'dark' });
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
    fireEvent.click(within(await sheet()).getByRole('button', { name: 'Share' }));
    expect(onShare).toHaveBeenCalledOnce();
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

  it('shows the range row on Weeks and the usage views, and none on 5-hour sessions', () => {
    const { view } = viewOf({ back: 0, kind: 'preset', preset: '4weeks' });
    for (const tab of ['weeks', 'tokens', 'activity', 'projects', 'conversations', 'tools', 'insights'] as const) {
      renderShell({ tab, view });
      expect(document.querySelector('.phone-range'), tab).toBeTruthy();
      cleanup();
    }
    renderShell({ tab: 'sessions' });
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

  it('has a Filters button and the unit on Tokens and Activity, its sheet opening each filter\'s list and back', async () => {
    const view = { ...viewOf({ back: 0, kind: 'preset', preset: '4weeks' }).view, filters: { models: ['claude-opus-5-5'] }, onFilter: vi.fn() };
    renderShell({ tab: 'tokens', view });
    expect(screen.getByRole('button', { name: 'API $' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filters, 1 set' }));
    fireEvent.click(within(await sheet()).getByRole('button', { name: /Model/ }));
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();

    // Reopened after being left on a list, the sheet starts at the three filters.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Project/ }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await closed();
    fireEvent.click(screen.getByRole('button', { name: 'Filters, 1 set' }));
    expect(await screen.findByRole('dialog', { name: 'Filters' })).toBeTruthy();
    cleanup();

    renderShell({ tab: 'weeks', view });
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'API $' })).toBeNull();
  });

  it.each(['Filters', 'Last 4 weeks'])('drops the sheet of %s when Back leaves its view, so that it does not come back on its own', async (opener) => {
    const view = { ...viewOf({ back: 0, kind: 'preset', preset: '4weeks' }).view, onFilter: vi.fn() };
    const { goTo } = renderShell({ tab: 'tokens', view });
    fireEvent.click(screen.getByRole('button', { name: opener }));
    await sheet();
    goTo('browse');
    await closed();
    goTo('tokens', view);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the usage range in the Conversations bar link, and none in Summary and Browse', () => {
    renderShell({ picked: { usage: { back: 1, kind: 'preset', preset: '4weeks' } }, tab: 'plans' });
    expect(bar().getByRole('link', { name: 'Conversations' }).getAttribute('href')).toBe('#/conversations?range=4weeks&back=1');
    expect(bar().getByRole('link', { name: 'Summary' }).getAttribute('href')).toBe('#/summary');
    expect(bar().getByRole('link', { name: 'Browse' }).getAttribute('href')).toBe('#/browse');
  });
});
