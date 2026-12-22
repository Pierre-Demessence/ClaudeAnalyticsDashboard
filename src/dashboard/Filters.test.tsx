import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { UsageRecord } from '@/core/types';
import type { FilterKind } from '@/dashboard/filtersData';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { FilterRow, FiltersButton, FilterSheet } from '@/dashboard/Filters';
import { viewOver } from '@/dashboard/rangeTesting';
import { tabHref } from '@/dashboard/tabs';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };

function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(NOW - ago).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\secret', gitBranch: 'hush', input: 0, key: ts, model: 'claude-opus-5-5', output: 2_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

/** Two projects, each on its own branch and model, a call without a branch, and a project from before this week. */
const RECORDS = [
  rec(HOUR_MS),
  rec(2 * HOUR_MS, { cwd: 'S:\\Dev\\other', gitBranch: 'main', model: 'claude-haiku-4-5', output: 1_000_000, sessionId: 's2' }),
  rec(3 * HOUR_MS, { gitBranch: undefined, output: 1000 }),
  // A session keeps the project it started in.
  rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', gitBranch: 'gone', sessionId: 's3' }),
];

/** This week's Tokens view under `filters`. */
function viewWith(filters: PickedFilters = {}, anonymous = false) {
  // The weekly limit resets in three days, so "This week" began four days ago.
  const snapshots = [{ source: 'endpoint' as const, ts: new Date(NOW - 10 * 60_000).toISOString(), weekly: 42, weeklyResetsAt: new Date(NOW + 3 * DAY_MS).toISOString() }];
  const { view } = viewOver({ endpointEnabled: true, now: NOW, planHistory: [], records: RECORDS, snapshots, timeZone: 'UTC' }, WEEK, undefined, 'tokens');
  const onFilter = vi.fn<(picked: PickedFilters) => void>();
  return { ...view, filters, history: anonymous ? anonymizeRanged(view.history) : view.history, onFilter } satisfies HistoryView;
}

/** The key of the value with the `rank`th most tokens, the largest first. */
const keyOf = (view: ReturnType<typeof viewWith>, query: 'branchOptions' | 'projectOptions', rank: number) => view.history.usage[query]!.filter(row => row.key).sort((a, b) => b.output! - a.output!)[rank]!.key!;
const optionTexts = () => screen.getAllByRole('option').map(option => option.textContent);

describe('desktop filter row', () => {
  afterEach(cleanup);

  const renderRow = (view: HistoryView) => render(<FilterRow view={view} />, { wrapper: TipProvider });

  it('opens on All for the three filters, without a way to clear them, and on Tokens', () => {
    renderRow(viewWith());
    expect(screen.getAllByRole('combobox').map(button => button.getAttribute('aria-label'))).toEqual(['Project All', 'Model All', 'Branch All']);
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tokens' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('lists the range\'s values by tokens, a branch beside its project, and picks by key', () => {
    const view = viewWith();
    renderRow(view);
    fireEvent.click(screen.getByRole('combobox', { name: 'Branch All' }));
    expect(optionTexts()).toEqual(['hush secret2.00m', 'main other1.00m']);
    fireEvent.click(screen.getByRole('option', { name: /main/ }));
    expect(view.onFilter).toHaveBeenCalledWith({ branches: [keyOf(view, 'branchOptions', 1)] });
  });

  it('opens a list with the picked values on top, and leaves a value checked there where it is', () => {
    const smaller = keyOf(viewWith(), 'projectOptions', 1);
    const view = viewWith({ projects: [smaller] });
    const { rerender } = renderRow(view);
    fireEvent.click(screen.getByRole('combobox', { name: 'Project other' }));
    expect(optionTexts()).toEqual(['other1.00m', 'secret2.00m']);
    rerender(<FilterRow view={{ ...view, filters: { projects: [smaller, keyOf(view, 'projectOptions', 0)] } }} />);
    expect(optionTexts()).toEqual(['other1.00m', 'secret2.00m']);
  });

  it('narrows a list to what is typed', () => {
    renderRow(viewWith());
    fireEvent.click(screen.getByRole('combobox', { name: 'Project All' }));
    expect(optionTexts()).toHaveLength(2);
    fireEvent.change(screen.getByRole('combobox', { name: 'Search projects' }), { target: { value: 'oth' } });
    expect(optionTexts()).toEqual(['other1.00m']);
  });

  it('says what is picked, keeps a value the range lacks, and clears one filter or all', () => {
    const view = viewWith({ models: ['claude-sonnet-5-5'], projects: ['nobody'], unit: 'usd' });
    renderRow(view);
    expect(screen.getAllByRole('combobox').map(button => button.getAttribute('aria-label'))).toEqual(['Project Not in this range', 'Model Sonnet 5.5', 'Branch All']);
    fireEvent.click(screen.getByRole('combobox', { name: 'Model Sonnet 5.5' }));
    expect(screen.getByRole('option', { name: /Sonnet 5.5/ }).textContent).toBe('Sonnet 5.5Not in this range');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear' }));
    expect(view.onFilter).toHaveBeenLastCalledWith({ models: [], projects: ['nobody'], unit: 'usd' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(view.onFilter).toHaveBeenLastCalledWith({ unit: 'usd' });
  });

  it('keeps the count apart from a long name, which says itself in full when cut off', () => {
    const view = viewWith({ projects: [keyOf(viewWith(), 'projectOptions', 0), keyOf(viewWith(), 'projectOptions', 1)] });
    renderRow(view);
    const button = within(screen.getByRole('combobox', { name: 'Project secret +1' }));
    const name = button.getByText('secret');
    expect(button.getByText('+1')).not.toBe(name);
    Object.defineProperties(name, { clientWidth: { value: 80 }, scrollWidth: { value: 120 } });
    fireEvent.pointerEnter(name, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toBe('secret');
  });

  it.each([['branch', 'hush'], ['project', 'secret']])('says a branch and its project in full when the %s is cut off', (_, part) => {
    renderRow(viewWith());
    fireEvent.click(screen.getByRole('combobox', { name: 'Branch All' }));
    const option = within(screen.getByRole('option', { name: /hush/ }));
    const cut = option.getByText(part);
    expect(option.getByText('hush')).not.toBe(option.getByText('secret'));
    Object.defineProperties(cut, { clientWidth: { value: 80 }, scrollWidth: { value: 120 } });
    fireEvent.pointerEnter(cut.parentElement!, { pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toBe('hush secret');
  });

  it('switches the unit, keeping the filters', () => {
    const view = viewWith({ models: ['claude-opus-5-5'] });
    renderRow(view);
    fireEvent.click(screen.getByRole('button', { name: 'API $' }));
    expect(view.onFilter).toHaveBeenCalledWith({ models: ['claude-opus-5-5'], unit: 'usd' });
  });

  it.each([['Project', 'projectOptions'], ['Branch', 'branchOptions']] as const)('shows no real name in the %s options with Hide names on, and puts keys only in the hash', (label, query) => {
    const view = viewWith({}, true);
    const { baseElement } = renderRow(view);
    fireEvent.click(screen.getByRole('combobox', { name: `${label} All` }));
    fireEvent.click(screen.getAllByRole('option')[0]!);
    for (const secret of ['secret', 'hush', 'other', 'main', 'Dev'])
      expect(baseElement.innerHTML).not.toContain(secret);
    const hash = tabHref('tokens', {}, view.onFilter.mock.calls[0]![0]);
    expect(hash).toContain(`=${keyOf(view, query, 0)}`);
    for (const secret of ['secret', 'hush', 'Project', 'branch%20', 'branch+'])
      expect(hash).not.toContain(secret);
  });
});

describe('phone filters', () => {
  afterEach(cleanup);

  function renderSheet(view: HistoryView, kind?: FilterKind) {
    const onKind = vi.fn();
    render(<FilterSheet kind={kind} onClose={vi.fn()} onKind={onKind} open view={view} />, { wrapper: TipProvider });
    return onKind;
  }

  it('names the button by how many values are picked', () => {
    const open = vi.fn();
    render(<FiltersButton count={2} onOpen={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Filters, 2 set' }));
    expect(open).toHaveBeenCalled();
    cleanup();
    render(<FiltersButton count={0} onOpen={open} />);
    expect(screen.getByRole('button', { name: 'Filters' }).textContent).toBe('');
  });

  it('has a row per filter with what it holds, opening its list, and Clear all', () => {
    const view = viewWith({ models: ['claude-opus-5-5'] });
    const onKind = renderSheet(view);
    const dialog = within(screen.getByRole('dialog', { name: 'Filters' }));
    expect(dialog.getAllByRole('button').map(button => button.textContent)).toEqual(['Clear all', 'ProjectAll', 'ModelOpus 5.5', 'BranchAll']);
    fireEvent.click(dialog.getByRole('button', { name: /Branch/ }));
    expect(onKind).toHaveBeenCalledWith('branches');
    fireEvent.click(dialog.getByRole('button', { name: 'Clear all' }));
    expect(view.onFilter).toHaveBeenCalledWith({ unit: undefined });
  });

  it('lists one filter\'s values with a way back, and picks them', () => {
    const view = viewWith();
    const onKind = renderSheet(view, 'projects');
    expect(screen.getByRole('dialog', { name: 'Project' })).toBeTruthy();
    expect(optionTexts()).toEqual(['secret2.00m', 'other1.00m']);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /other/ }));
    expect(view.onFilter).toHaveBeenCalledWith({ projects: [keyOf(view, 'projectOptions', 1)] });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onKind).toHaveBeenCalledWith(undefined);
  });
});
