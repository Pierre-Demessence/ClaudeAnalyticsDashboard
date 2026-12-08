import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Status } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { buildSummary } from '@/core/summary';
import { TipProvider } from '@/dashboard/Tip';
import { UserMenu } from '@/dashboard/UserMenu';

function summary(status: Status = {}): Summary {
  return { ...buildSummary({ endpointEnabled: true, now: Date.now(), planHistory: [], records: [], snapshots: [], timeZone: 'UTC' }), plan: 'max5', status };
}

function renderMenu(props: Partial<Parameters<typeof UserMenu>[0]> = {}) {
  const handlers = { onChooseTheme: vi.fn(), onOpenSettings: vi.fn(), onToggleAnonymous: vi.fn() };
  render(<TipProvider><UserMenu anonymous={false} summary={summary()} theme="light" {...handlers} {...props} /></TipProvider>);
  return handlers;
}

const trigger = () => screen.getByRole('button', { name: /My dashboard/ });

/** Opens the menu. A browser turns Enter or Space on the focused button into this click. */
async function open() {
  trigger().focus();
  fireEvent.click(trigger());
  return screen.findByRole('menu');
}

describe('user menu', () => {
  afterEach(cleanup);

  it('names the plan on its button, and the plan and the collector in the menu', async () => {
    renderMenu({ summary: summary({ lastRunAt: new Date(Date.now() - 16_000).toISOString() }) });
    expect(trigger().textContent).toBe('My dashboardMax plan');
    const menu = await open();
    expect(menu.textContent).toContain('Max plan');
    expect(menu.textContent).toMatch(/Collector OK · ran 1\d seconds ago/);
    expect(menu.querySelector('.status-dot.ok')).toBeTruthy();
  });

  it('says the last run failed, with the error behind an info tip', async () => {
    renderMenu({ summary: summary({ lastError: 'EACCES: permission denied' }) });
    const menu = await open();
    expect(menu.textContent).toContain('Last run failed');
    expect(menu.textContent).not.toContain('Collector OK');
    expect(menu.querySelector('.status-dot.bad')).toBeTruthy();
    fireEvent.focus(screen.getByRole('button', { name: 'About the failed run' }));
    expect(screen.getByRole('tooltip').textContent).toBe('EACCES: permission denied');
  });

  it('ends with the running version, on every install', async () => {
    renderMenu({ update: { noticeShown: false, onCloseNotice: vi.fn(), onOpenDialog: vi.fn(), version: '0.6.2' } });
    const menu = await open();
    expect(menu.lastElementChild!.textContent).toBe('Version 0.6.2');
    expect(within(menu).getByRole('menuitem', { name: 'Version 0.6.2' }).getAttribute('href')).toContain('/releases/tag/v0.6.2');
    expect(within(menu).queryByRole('menuitem', { name: /^Update to/ })).toBeNull();
  });

  it('shows no version line before the server has answered', async () => {
    renderMenu();
    const menu = await open();
    expect(menu.textContent).not.toContain('Version');
  });

  it('offers "Update to <version>" when one is out, which opens the update dialog', async () => {
    const onOpenDialog = vi.fn();
    renderMenu({ update: { latest: '0.6.3', noticeShown: false, onCloseNotice: vi.fn(), onOpenDialog, version: '0.6.2' } });
    await open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Update to 0.6.3' }));
    expect(onOpenDialog).toHaveBeenCalledTimes(1);
  });

  it('keeps Settings disabled until the first summary arrives', async () => {
    const { onOpenSettings } = renderMenu({ summary: undefined });
    await open();
    const item = screen.getByRole('menuitem', { name: 'Settings' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(item);
    expect(onOpenSettings).not.toHaveBeenCalled();
  });

  it('lists its items, and closes on Escape with the focus back on its button', async () => {
    renderMenu();
    await open();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Settings']);
    expect(screen.getByRole('menuitemcheckbox', { name: 'Hide names' })).toBeTruthy();
    expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual(['Light', 'Dark']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(trigger());
    await open();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('moves between the items with the arrow keys', async () => {
    renderMenu();
    await open();
    const items = () => [...screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const at = () => items().indexOf(document.activeElement as HTMLElement);
    const press = async (key: string, expected: number) => {
      fireEvent.keyDown(document.activeElement!, { key });
      await waitFor(() => expect(at()).toBe(expected));
    };
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    await waitFor(() => expect(at()).toBeGreaterThanOrEqual(0));
    const first = at();
    await press('ArrowDown', first + 1);
    await press('ArrowDown', first + 2);
    await press('ArrowUp', first + 1);
  });

  it('opens Settings', async () => {
    const { onOpenSettings } = renderMenu();
    await open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('switches Hide names, and stays open', async () => {
    const { onToggleAnonymous } = renderMenu({ anonymous: true });
    await open();
    const item = screen.getByRole('menuitemcheckbox', { name: 'Hide names' });
    expect(item.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(item);
    expect(onToggleAnonymous).toHaveBeenCalledOnce();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('chooses the theme', async () => {
    const { onChooseTheme } = renderMenu({ theme: 'dark' });
    await open();
    expect(screen.getByRole('menuitemradio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Light' }));
    expect(onChooseTheme).toHaveBeenCalledWith('light');
  });
});
