import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ConversationPage as Conversation } from '@/core/conversation';
import type { UsageRecord } from '@/core/types';
import type { PickedFilters } from '@/dashboard/tabs';

import { buildConversation } from '@/core/conversation';
import { createRecordIndex } from '@/core/recordIndex';
import { anonymizeConversation } from '@/dashboard/anonymize';
import { ConversationPage } from '@/dashboard/ConversationPage';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

const T0 = Date.parse('2026-12-08T12:00:00Z');
const MINUTE = 60_000;

/** $4 of Opus 5.5 input by default, a minute after `T0` times `i`. */
function rec(i: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', format: 11, gitBranch: 'main', input: 1_000_000, key: `k${i}${JSON.stringify(extra)}`, model: 'claude-opus-5-5', output: 0, project: 'p', sessionId: 's', ts: new Date(T0 + i * MINUTE).toISOString(), ...extra };
}

const RECORDS = [
  rec(0, { promptId: 'a', tools: { Read: 2 } }),
  rec(1, { agentId: 'a1', agentType: 'Explore', input: 500_000, model: 'claude-haiku-4-5', sidechain: true, tools: {} }),
  rec(2, { promptId: 'b', skill: 'commit', tools: { Bash: 1 } }),
];

/** The page of session `s` in `records`, the other conversations there giving the medians. */
const pageOf = (records: UsageRecord[] = RECORDS, title?: string) => buildConversation(createRecordIndex(records), 's', [], title)!;

function viewOf(filters: PickedFilters = {}) {
  const { view } = viewOver({ endpointEnabled: false, now: T0 + 60 * MINUTE, planHistory: [], records: RECORDS, snapshots: [], timeZone: 'UTC' }, { back: 0, kind: 'preset', preset: 'week' });
  return { ...view, filters };
}

interface Options {
  error?: string;
  filters?: PickedFilters;
  missing?: boolean;
  page?: Conversation;
  phone?: boolean;
}

function show({ error, filters, missing = false, page, phone = false }: Options) {
  return render(<ConversationPage phone={phone} state={{ error, missing, page }} view={viewOf(filters)} />, { wrapper: TipProvider });
}

const totals = () => screen.getByRole('region', { name: 'Conversation totals' });
const tile = (label: string) => within(totals()).getByText(label).closest('.tile')!.textContent;
const lanes = () => within(screen.getByRole('table', { name: 'Main agent and subagents' })).getAllByRole('row').slice(1).map(row => [...row.querySelectorAll('[role="rowheader"], [role="cell"]:not(.lane-plot)')].map(cell => cell.textContent));
const headings = () => screen.queryAllByRole('heading', { level: 2 }).map(h => h.textContent);

/** Measures every plot 300 px wide from the left edge, as jsdom lays nothing out. */
function measurePlots() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 300 } as DOMRect);
}

describe('conversation page', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('heads itself with the title, where it ran and the way back to the list as it was', () => {
    show({ filters: { unit: 'usd' }, page: pageOf(RECORDS, 'Fix it') });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fix it');
    expect(screen.getByText('app · main')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Conversations' }).getAttribute('href')).toBe('#/conversations?unit=usd');
  });

  it('is named by where it ran without a title, its path on that name', () => {
    show({ page: pageOf() });
    const name = screen.getByRole('heading', { level: 1 });
    expect(name.textContent).toBe('app · main');
    expect(screen.getAllByText('app · main')).toHaveLength(1);
    fireEvent.focus(name);
    expect(screen.getByRole('tooltip').textContent).toBe('s:\\Dev\\app');
  });

  it('gives the totals of the whole conversation', () => {
    show({ page: pageOf() });
    expect(tile('Tokens')).toContain('2.50m');
    expect(tile('Active time')).toContain('2 min');
    expect(tile('Calls')).toBe('Calls32 prompts');
    expect(tile('Cache hit')).toContain('0%');
    expect(tile('Compactions')).toBe('Compactions0');
    expect(screen.queryByText(/your median/)).toBeNull();
  });

  it('grades its cache beside the hit, with the share of the cost lost and what lost means', () => {
    show({ page: { ...pageOf(), grade: { letter: 'C', lost: 0.076 } } });
    const hit = within(totals()).getByText('Cache hit').closest<HTMLElement>('.tile')!;
    expect(hit.querySelector('.cache-grade')!.textContent).toBe('grade C');
    expect(hit.querySelector('.cache-grade')!.getAttribute('data-grade')).toBe('C');
    expect(hit.querySelector('.trend-change')!.textContent).toBe('7% of the cost lost');
    fireEvent.focus(hit);
    expect(screen.getByRole('tooltip').textContent).toBe('Lost: what writing the cache again cost beyond reading it, after a pause, a model switch or no known reason.');
  });

  it('keeps your usual under the grade when nothing to speak of was lost', () => {
    show({ page: { ...pageOf(), grade: { letter: 'A', lost: 0.009 } } });
    expect(tile('Cache hit')).toBe('Cache hit0%grade Ayour usual 0%');
  });

  it('has no grade and no tooltip on a conversation too small to grade', () => {
    const { grade: _grade, ...page } = pageOf();
    show({ page });
    const hit = within(totals()).getByText('Cache hit').closest<HTMLElement>('.tile')!;
    expect(hit.textContent).toBe('Cache hit0%your usual 0%');
    expect(hit.hasAttribute('tabindex')).toBe(false);
  });

  it('says how many times the median its tokens and cost are, from twice it', () => {
    const small = ['b', 'c', 'd'].map((sessionId, i) => rec(10 + i, { input: 100_000, sessionId }));
    show({ page: pageOf([...RECORDS, ...small]) });
    expect(tile('Tokens')).toContain('25× your median');
    expect(tile('Cost')).toMatch(/\d+× your median/);
    fireEvent.focus(within(totals()).getAllByText(/your median/)[0]!);
    expect(screen.getByRole('tooltip').textContent).toBe('Against the median of all your conversations.');
  });

  it('gives no number of prompts for calls recorded without them', () => {
    show({ page: pageOf([rec(0, { format: undefined })]) });
    expect(tile('Calls')).toBe('Calls1— prompts');
  });

  it('gives each agent a row of the chart, in the unit', () => {
    show({ page: pageOf() });
    expect(headings()).toEqual(['Main agent and subagents', 'Tools', 'Skills and commands']);
    expect(lanes()).toEqual([
      ['Main agent', 'Opus', '2 calls', '2.00m', '$8.00'],
      ['Explore × 1', 'Haiku', '1 call', '500k', '$0.50'],
    ]);
    expect(screen.getByRole('columnheader', { name: 'Tokens per call' })).toBeTruthy();
    cleanup();
    show({ filters: { unit: 'usd' }, page: pageOf() });
    expect(screen.getByRole('columnheader', { name: 'API $ per call' })).toBeTruthy();
  });

  it('draws one plain chart without subagents', () => {
    show({ page: pageOf([RECORDS[0]!, RECORDS[2]!]) });
    expect(headings()[0]).toBe('Tokens per call');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('img', { name: 'Tokens per call of the conversation' })).toBeTruthy();
  });

  it('measures the main row\'s plot once a reload brings the first subagent', () => {
    const observed = new Set<Element>();
    vi.stubGlobal('ResizeObserver', class {
      element?: Element;
      observe(element: Element) {
        this.element = element;
        observed.add(element);
      }

      disconnect() {
        observed.delete(this.element!);
      }
    });
    const { rerender } = show({ page: pageOf([RECORDS[0]!, RECORDS[2]!]) });
    rerender(<ConversationPage phone={false} state={{ missing: false, page: pageOf() }} view={viewOf()} />);
    expect([...observed]).toEqual([screen.getByRole('table').querySelector('.chart-plot')]);
  });

  it('reads the bar under the pointer, or tapped, until it is left', () => {
    measurePlots();
    show({ page: pageOf() });
    const plot = document.querySelector('.chart-plot')!;
    // 60 places over 300 px: the third bar, the second call of the main agent.
    fireEvent.pointerMove(plot, { clientX: 12, pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').textContent).toBe('Call 3Main agent1.00m');
    fireEvent.pointerLeave(plot.closest('[role="rowgroup"]')!, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.pointerUp(plot, { clientX: 7, pointerType: 'touch' });
    expect(screen.getByRole('tooltip').textContent).toBe('Call 2Explore500k');
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('reads the bar in the row pointed at, which may be far below the first', () => {
    measurePlots();
    show({ page: pageOf() });
    const [main, explore] = [...document.querySelectorAll('.lane .chart-plot')];
    fireEvent.pointerMove(explore!, { clientX: 7, pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').closest('.chart-plot')).toBe(explore);
    fireEvent.pointerMove(main!, { clientX: 7, pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').closest('.chart-plot')).toBe(main);
  });

  it('keeps the readout in the window when its row runs past an edge', () => {
    let readout = { bottom: 60, top: -40 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const past = this.classList.contains('chart-readout') ? readout : { bottom: 0, top: 0 };
      return { ...past, left: 0, width: 300 } as DOMRect;
    });
    show({ page: pageOf() });
    const plot = document.querySelector('.chart-plot')!;
    fireEvent.pointerMove(plot, { clientX: 7, pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').style.translate).toBe('0 40px');
    readout = { bottom: window.innerHeight + 30, top: window.innerHeight - 70 };
    fireEvent.pointerMove(plot, { clientX: 12, pointerType: 'mouse' });
    expect(screen.getByRole('tooltip').style.translate).toBe('0 -30px');
  });

  it('holds 115 bars in the phone\'s plain chart at 390 px, and one per 3 px on the desktop', () => {
    // The plot's width on a 390 px phone.
    vi.stubGlobal('ResizeObserver', class {
      report: ResizeObserverCallback;
      constructor(report: ResizeObserverCallback) {
        this.report = report;
      }

      observe() {
        this.report([{ contentRect: { height: 170, width: 284 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }

      disconnect() {}
    });
    const page = pageOf(Array.from({ length: 96 }, (_, i) => rec(i)));
    const places = () => document.querySelector('.chart-bars')!.getAttribute('viewBox');
    show({ page, phone: true });
    expect(places()).toBe('0 0 96 170');
    cleanup();
    show({ page });
    // 94 fit, so two calls a bar, in the fewest places a desktop plot is cut into.
    expect(places()).toBe('0 0 60 170');
  });

  it('sums its tools and skills, without a Tools card for a conversation recorded without them', () => {
    show({ page: pageOf() });
    const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
    expect([...card('Tools').querySelectorAll('li')].map(row => row.textContent)).toEqual(['Read2', 'Bash1']);
    expect(card('Skills and commands').textContent).toContain('commit');
    cleanup();
    show({ page: pageOf([rec(0)]) });
    expect(headings()).toEqual(['Tokens per call']);
  });

  describe('failed tool calls', () => {
    /** `calls` of each tool, `failed` of its results by reason. */
    function toolCall(i: number, tools: Record<string, number>, errors: UsageRecord['errors'] = {}, extra: Partial<UsageRecord> = {}): UsageRecord {
      const context = Object.fromEntries(Object.entries(tools).map(([name, calls]) => [name, { chars: 1, images: 0, results: calls }]));
      return rec(i, { context, errors, tools, ...extra });
    }
    const toolRows = () => [...screen.getByRole('heading', { name: 'Tools' }).closest('section')!.querySelectorAll('li')];
    const failing = [
      toolCall(0, { Bash: 71, Edit: 54, Read: 96 }, { Bash: { failed: 4, timeout: 1 }, Edit: { invalid: 1 } }),
      toolCall(1, { A: 9, B: 8, C: 7, D: 6, E: 5, F: 4, G: 3 }, { G: { failed: 1 } }),
    ];

    it('shows each tool\'s beside its calls, none on a tool without one, and they sum to the conversation\'s', () => {
      show({ page: pageOf(failing) });
      expect(toolRows().map(row => [...row.children].map(part => part.textContent).filter(Boolean))).toEqual([
        ['Read', '96'],
        ['Bash', '71', '5 failed'],
        ['Edit', '54', '1 failed'],
        ['A', '9'],
        ['B', '8'],
        ['C', '7'],
        ['D', '6'],
        ['E', '5'],
        ['2 more tools', '7', '1 failed'],
      ]);
    });

    it('reads a line\'s reasons in its readout, under the tool\'s name', () => {
      show({ page: pageOf(failing) });
      fireEvent.focus(toolRows()[1]!);
      const readout = screen.getByRole('tooltip');
      expect(readout.querySelector('strong')!.textContent).toBe('Bash');
      expect([...readout.querySelectorAll('li')].map(reason => reason.textContent)).toEqual(['Command failed4', 'Timed out1']);
      expect(toolRows()[0]!.hasAttribute('tabindex')).toBe(false);
    });

    it('shows no failure figure once 1 call in 100 lacks the quality fields', () => {
      const calls = (uncovered: number) => [
        ...Array.from({ length: 100 - uncovered }, (_, i) => toolCall(i, { Bash: 1 }, { Bash: { failed: 1 } })),
        ...Array.from({ length: uncovered }, (_, i) => toolCall(100 + i, { Bash: 1 }, { Bash: { failed: 1 } }, { format: undefined })),
      ];
      show({ page: pageOf(calls(0)) });
      expect(toolRows()[0]!.textContent).toBe('Bash100100 failed');
      cleanup();
      show({ page: pageOf(calls(1)) });
      expect(toolRows()[0]!.textContent).toBe('Bash100');
      expect(screen.queryByText(/failed$/)).toBeNull();
    });
  });

  it('says so for a conversation that is not stored, with the way back', () => {
    show({ missing: true });
    expect(screen.getByText('No such conversation.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Conversations' }).getAttribute('href')).toBe('#/conversations');
    expect(screen.queryByRole('group', { name: 'Unit' })).toBeNull();
  });

  it('shows that it is loading, then an error in its place', () => {
    show({});
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    cleanup();
    show({ error: 'boom' });
    expect(screen.getByRole('alert').textContent).toBe('boom');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('leaves the way back and the name to the shell on a phone', () => {
    show({ page: pageOf(RECORDS, 'Fix it'), phone: true });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Conversations' })).toBeNull();
    expect(screen.getByText('app · main')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Unit' })).toBeTruthy();
  });

  it('shows no name, path, branch or title with names hidden', () => {
    const { container } = show({ page: anonymizeConversation(pageOf(RECORDS, 'Fix it')) });
    fireEvent.focus(screen.getByText(/^Project \d+ · /));
    expect(container.textContent + screen.getByRole('tooltip').textContent).not.toMatch(/Fix it|app|main(?! agent)|Dev/i);
  });
});
