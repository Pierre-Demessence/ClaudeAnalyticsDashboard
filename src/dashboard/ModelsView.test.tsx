import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { QUALITY_FORMAT } from '@/core/quality';
import { buildRanged } from '@/core/ranged';
import { ModelsView } from '@/dashboard/ModelsView';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

/** A Monday noon: the hours before it are on its day in every zone a test runs in. */
const NOW = Date.parse('2026-10-19T12:00:00Z');
const RANGE: RangeChoice = { back: 0, kind: 'preset', preset: '4weeks' };

const SONNET = 'claude-sonnet-5-6';
const HAIKU = 'claude-haiku-5-5';

/** 1M output tokens of Opus 5.5 by default, read with the fields prompts need. */
function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(NOW - ago).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', format: QUALITY_FORMAT, input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

const agent = (ago: number, agentId: string, extra: Partial<UsageRecord> = {}) => rec(ago, { agentId, agentType: 'Explore', sidechain: true, ...extra });

interface Options {
  filters?: PickedFilters;
  phone?: boolean;
  onFilter?: (filters: PickedFilters) => void;
}

/** The page over `records`, its data as the server answers the request Models makes: without the model filter. */
function renderModels(records: UsageRecord[], { filters, onFilter, phone = false }: Options = {}) {
  const input: SummaryInput = { endpointEnabled: false, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC' };
  const { view } = viewOver(input, RANGE, undefined, 'models');
  const history = buildRanged(input, view.range, { branches: filters?.branches, projects: filters?.projects }, { view: 'models' });
  const shown: HistoryView = { ...view, filters, history, modelsPage: true, onFilter };
  return render(<ModelsView phone={phone} view={shown} />, { wrapper: TipProvider });
}

/** Opus: the main agent of two prompts and one subagent. Sonnet: one prompt and one subagent's calls. Haiku: subagents only. */
const mixed = [
  rec(HOUR_MS, { promptId: 'p1' }),
  rec(HOUR_MS - 1000, { promptId: 'p1' }),
  rec(2 * DAY_MS, { promptId: 'p2' }),
  rec(3 * DAY_MS, { model: SONNET, promptId: 'p3' }),
  agent(4 * DAY_MS, 'a1'),
  agent(5 * DAY_MS, 'a2', { agentType: 'reviewer', model: SONNET }),
  agent(5 * DAY_MS - 1000, 'a2', { agentType: 'reviewer', model: SONNET }),
  agent(6 * DAY_MS, 'a3', { model: HAIKU }),
  agent(7 * DAY_MS, 'a4', { model: HAIKU }),
];

const card = (name: string) => screen.getByRole('heading', { name, level: 2 }).closest('section')!;
const headings = () => screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent);
/** A card's lines as "label | count | share". */
const figures = (name: string) => [...card(name).querySelectorAll('.model-figures > div')].map(line => [...line.children].map(cell => cell.textContent).join(' | '));
const sides = (name: string) => [...card(name).querySelectorAll('.model-sides p')].map(side => `${side.textContent}${side.hasAttribute('data-lead') ? ' (lead)' : ''}`);
const rows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1).map(row => [...row.children].map(cell => cell.textContent.replaceAll('\u00A0', ' ')));
const columns = () => (document.querySelector('.model-cards') as HTMLElement).style.getPropertyValue('--columns');

describe('models page', () => {
  afterEach(cleanup);

  it('gives each family a card with its main and subagent calls and its four shares', () => {
    renderModels(mixed);
    expect(headings()).toEqual(['Opus', 'Sonnet', 'Haiku', 'Versions', 'Subagents launched, by type', 'Model ratios']);
    expect(sides('Opus')).toEqual(['75%Main agent (lead)', '25%Subagents']);
    expect(sides('Haiku')).toEqual(['0%Main agent', '100%Subagents (lead)']);
    expect(figures('Opus')).toEqual(['Your prompts | 2 | 67%', 'Subagents launched | 1 | 25%', 'Tokens | 4.00m | 44%', expect.stringMatching(/^API cost \| \$\d+\.\d\d \| \d+%$/)]);
    expect(figures('Haiku')[0]).toBe('Your prompts | 0 | 0%');
    expect(columns()).toBe('3');
  });

  it('lists the versions with their days, and the largest share of each column marked', () => {
    renderModels(mixed);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map(head => head.textContent)).toEqual(['Version', 'Used', 'Prompts', 'Subagents', 'Tokens', 'API cost']);
    expect(rows(table).map(row => row.slice(0, 5))).toEqual([
      ['Opus 5.5', '15 – 19 Oct', '67%', '25%', '44%'],
      ['Sonnet 5.6', '14 – 16 Oct', '33%', '25%', '33%'],
      ['Haiku 5.5', '12 – 13 Oct', '0%', '50%', '22%'],
    ]);
    expect([...table.querySelectorAll('td[data-largest]')].map(cell => cell.textContent)).toEqual(expect.arrayContaining(['67%', '50%', '44%']));
    expect(table.querySelectorAll('td[data-largest]')).toHaveLength(4);
  });

  it('counts the subagents launched by type, split by family', () => {
    renderModels(mixed);
    const lines = within(card('Subagents launched, by type')).getAllByRole('listitem').filter(line => line.closest('.type-rows'));
    expect(lines.map(line => line.textContent)).toEqual(['Explore3', 'reviewer1']);
    expect(within(lines[0]!).getByRole('img').getAttribute('aria-label')).toBe('Opus 1, Haiku 2');
  });

  it('gives a share above 0 and under 1 % as "<1%"', () => {
    renderModels([rec(HOUR_MS, { output: 1_000_000_000 }), rec(2 * HOUR_MS, { model: HAIKU, output: 1000 })]);
    expect(figures('Haiku')[2]).toBe('Tokens | 1.00k | <1%');
  });

  it('gives a side just under the whole as ">99%", beside the "<1%" of the other', () => {
    const calls = Array.from({ length: 299 }, (_, i) => rec(HOUR_MS + i * 1000, { output: 1 }));
    renderModels([...calls, agent(DAY_MS, 'a1', { output: 1 })]);
    expect(sides('Opus')).toEqual(['>99%Main agent (lead)', '<1%Subagents']);
    // $20 a MTok of output on Opus 5.5: not "$0".
    expect(figures('Opus')[3]).toBe('API cost | $0.01 | 100%');
  });

  it('says how many calls each side of the bar is', () => {
    renderModels(mixed);
    expect(within(card('Opus')).getByRole('img').getAttribute('aria-label')).toBe('Main agent 3 calls, Subagents 1 call');
    fireEvent.focus(within(card('Opus')).getByRole('img'));
    expect(screen.getByRole('tooltip').textContent).toBe('Main agent3 callsSubagents1 call');
  });

  it('gives one family half the row', () => {
    renderModels([rec(HOUR_MS, { promptId: 'p1' })]);
    expect(headings()).toEqual(['Opus', 'Versions', 'Model ratios']);
    expect(columns()).toBe('2');
    expect(figures('Opus')[0]).toBe('Your prompts | 1 | 100%');
  });

  it('has a dash for the subagents, no types and the versions on the full row without a subagent', () => {
    renderModels([rec(HOUR_MS, { promptId: 'p1' }), rec(2 * HOUR_MS, { model: SONNET, promptId: 'p2' })]);
    expect(figures('Opus')[1]).toBe('Subagents launched | 0 | —');
    expect(rows(screen.getByRole('table')).map(row => row[3])).toEqual(['—', '—']);
    expect(screen.queryByRole('heading', { name: 'Subagents launched, by type' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Versions' }).closest('.card-cell')!.className).toBe('card-cell span-12');
  });

  it('has a dash for the prompts once too many calls were read without what they need', () => {
    renderModels([rec(HOUR_MS, { format: undefined }), rec(2 * HOUR_MS, { model: SONNET, promptId: 'p2' })]);
    expect(figures('Sonnet')[0]).toBe('Your prompts |  | —');
    expect(rows(screen.getByRole('table')).map(row => row[2])).toEqual(['—', '—']);
  });

  it('shows the same with a model picked on another tab', () => {
    renderModels(mixed, { filters: { models: [SONNET], unit: 'usd' } });
    expect(headings()).toEqual(['Opus', 'Sonnet', 'Haiku', 'Versions', 'Subagents launched, by type', 'Model ratios']);
    expect(figures('Opus')[2]).toBe('Tokens | 4.00m | 44%');
  });

  it('puts the families in one table on a phone, with the main agent and subagents under it', () => {
    renderModels(mixed, { phone: true });
    expect(headings()).toEqual(['What each model does', 'Versions', 'Subagents launched, by type', 'Model ratios']);
    expect(document.querySelector('.model-cards')).toBeNull();
    const [shares, agents] = within(card('What each model does')).getAllByRole('table');
    expect(within(shares!).getAllByRole('columnheader').map(head => head.textContent)).toEqual(['Model', 'Prompts', 'Subagents', 'Tokens', 'API $']);
    expect(rows(shares!).map(row => row.slice(0, 4))).toEqual([['Opus', '67%', '25%', '44%'], ['Sonnet', '33%', '25%', '33%'], ['Haiku', '0%', '50%', '22%']]);
    expect(rows(agents!)).toEqual([['Opus', '75%', '', '25%'], ['Sonnet', '33%', '', '67%'], ['Haiku', '0%', '', '100%']]);
    // A version's days stand under its name.
    const versions = within(card('Versions')).getByRole('table');
    expect(rows(versions)[0]!.slice(0, 2)).toEqual(['Opus 5.515 – 19 Oct', '67%']);
    expect(within(versions).queryByRole('columnheader', { name: 'Used' })).toBeNull();
  });

  /** An hour of calls every 10 minutes per model, on each of the last three days: enough use for a ratio. */
  const worked = [1, 2, 3].flatMap(day => ['claude-opus-5-5', SONNET].flatMap((model, m) =>
    Array.from({ length: 13 }, (_, i) => rec(day * DAY_MS + (m * 3 + 1) * HOUR_MS - i * 600_000, { model, sessionId: `${day}-${model}` }))));

  it.each([false, true])('ends with the model ratios of the calls shown, on a phone: %s', (phone) => {
    renderModels(worked, { phone });
    expect(headings().at(-1)).toBe('Model ratios');
    const ratios = within(card('Model ratios')).getByRole('table');
    expect(within(ratios).getByRole('rowheader', { name: 'Opus' })).toBeTruthy();
    expect(within(ratios).getByRole('columnheader', { name: 'Sonnet' })).toBeTruthy();
  });

  it('says what the model ratios need while there is too little use', () => {
    renderModels(mixed);
    expect(within(card('Model ratios')).getByText(/at least 2 hours of active use each/)).toBeTruthy();
    expect(within(card('Model ratios')).queryByRole('table')).toBeNull();
  });

  it('shows an empty state for a period without usage', () => {
    renderModels([rec(60 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('offers to clear filters that match nothing, keeping the model picked elsewhere and the unit', () => {
    const onFilter = vi.fn();
    renderModels(mixed, { filters: { branches: ['nothing'], models: [SONNET], unit: 'usd' }, onFilter });
    expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onFilter).toHaveBeenCalledWith({ models: [SONNET], unit: 'usd' });
  });
});
