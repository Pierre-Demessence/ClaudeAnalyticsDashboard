import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { CommandKind, ToolContext, UsageRecord } from '@/core/types';
import type { UsageFilter } from '@/core/usageQuery';
import type { LoadedView } from '@/dashboard/history';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { QUALITY_FORMAT } from '@/core/quality';
import { buildRanged } from '@/core/ranged';
import { formatTokenCount } from '@/dashboard/format';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Tools } from '@/dashboard/Tools';
import { NEW_TOOL_LIST } from '@/dashboard/toolsData';

const NOW = Date.now();
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };

/** The tooltip text `el` shows when focused. */
function tipOf(el: Element): string {
  fireEvent.focus(el);
  const text = screen.getByRole('tooltip').textContent ?? '';
  fireEvent.blur(el);
  return text;
}

let keys = 0;
/** A call of 1000 Opus 5.5 output tokens read with the quality fields. */
function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', format: QUALITY_FORMAT, input: 0, key: `k${++keys}`, model: 'claude-opus-5-5', output: 1000, project: 'p', sessionId: 's1', ts: new Date(NOW - ago).toISOString(), ...extra };
}

const back = (results: number): ToolContext => ({ chars: 10, images: 0, results });

/** A call running `name` `calls` times, `failed` of them failing as `Command failed`. */
function ran(ago: number, name: string, calls: number, failed = 0, extra: Partial<UsageRecord> = {}): UsageRecord {
  return rec(ago, { context: { [name]: back(calls) }, errors: failed ? { [name]: { failed } } : undefined, tools: { [name]: calls }, ...extra });
}

function inputOf(records: UsageRecord[]): SummaryInput {
  const resetsAt = new Date(NOW + 3 * DAY_MS).toISOString();
  return {
    endpointEnabled: true,
    now: NOW,
    planHistory: [],
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 10 * 60_000).toISOString(), weekly: 42, weeklyResetsAt: resetsAt }],
    timeZone: 'UTC',
  };
}

function Harness({ phone, view }: { phone: boolean; view: LoadedView }) {
  const [list, setList] = useState(NEW_TOOL_LIST);
  return <Tools list={list} onList={setList} phone={phone} view={view} />;
}

interface Options {
  filter?: UsageFilter;
  onFilter?: LoadedView['onFilter'];
  phone?: boolean;
  unit?: 'usd';
}

function renderView(records: UsageRecord[], { filter, onFilter, phone = false, unit }: Options = {}) {
  const input = inputOf(records);
  const { view } = viewOver(input, WEEK, undefined, 'tools');
  const history = filter ? buildRanged(input, view.range, filter, { previous: view.history.previous, view: 'tools' }) : view.history;
  return render(<Harness phone={phone} view={{ ...view, filters: { ...filter, unit }, history, onFilter }} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const bodyRows = (name: string) => within(card(name)).getAllByRole('row').slice(1);
const heads = (name: string) => within(within(card(name)).getAllByRole('row')[0]!).getAllByRole('columnheader').map(th => th.textContent);
/** Each row's cells, the name's cell first. */
const cells = (name: string) => bodyRows(name).map(row => Array.from(row.children, cell => cell.textContent));
const names = (name: string) => bodyRows(name).map(row => row.querySelector('.tool-name')!.textContent);
const tiles = () => Array.from(screen.getByRole('region', { name: 'Tool totals' }).querySelectorAll('.tile'), tile => tile.textContent);

/** This week: Read is run the most, Monitor fails the most. */
const current = [
  ran(HOUR_MS, 'Bash', 10, 1, { linesAdded: 120, linesRemoved: 7, promptId: 'a' }),
  ran(2 * HOUR_MS, 'Monitor', 4, 3, { promptId: 'a' }),
  ran(3 * HOUR_MS, 'Read', 20, 0, { promptId: 'b' }),
];
/** The week before, and a call before it, so that the two weeks compare. */
const earlier = [
  ran(8 * DAY_MS, 'Bash', 5, 1, { linesAdded: 60, promptId: 'old' }),
  ran(30 * DAY_MS, 'Bash', 1),
];
const records = [...current, ...earlier];

describe('tools tab', () => {
  afterEach(cleanup);

  describe('its cards', () => {
    const titles = () => screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
    const spans = () => screen.getAllByRole('heading', { level: 2 }).map(h => h.closest('.card-cell')!.className.replace('card-cell ', ''));
    const withShell = [...records, ran(HOUR_MS, 'Bash', 1, 0, { commands: { git: 1 } })];

    it('holds the tiles, then the tools, the shell commands, the reasons, the skills, the calls per prompt and the output', () => {
      renderView(withShell);
      expect(tiles()).toHaveLength(4);
      expect(titles()).toEqual(['Tools', 'Shell commands', 'Why calls fail', 'Skills and commands', 'Calls per prompt', 'Where output goes']);
      expect(spans()).toEqual(['span-7', 'span-5', 'span-5', 'span-7', 'span-7', 'span-5']);
    });

    it('puts them in the phone\'s order on a phone', () => {
      renderView(withShell, { phone: true });
      expect(titles()).toEqual(['Tools', 'Why calls fail', 'Shell commands', 'Calls per prompt', 'Skills and commands', 'Where output goes']);
    });

    it('has no card of shell commands without one, the skills taking the whole row', () => {
      renderView(records);
      expect(titles()).toEqual(['Tools', 'Why calls fail', 'Skills and commands', 'Calls per prompt', 'Where output goes']);
      expect(spans()).toEqual(['span-7', 'span-5', 'span-12', 'span-7', 'span-5']);
    });
  });

  it('shows an empty state for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('offers to clear filters that match nothing', () => {
    const onFilter = vi.fn();
    renderView(records, { filter: { models: ['claude-haiku-4-5'] }, onFilter });
    expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onFilter).toHaveBeenCalledOnce();
  });

  describe('tiles', () => {
    it('gives the calls, the share that failed, the calls per prompt and the lines, against the week before', () => {
      renderView(records);
      expect(tiles()).toEqual([
        'Tool calls34Up 580%',
        // 4 failed results of 34, against 1 of 5.
        'Failed11.8%Down from 20.0%',
        // Two prompts of two calls and one; the week before, one of one.
        'Calls per prompt1.5MedianUp 50%',
        // The separator trails the change, so that a wrapped line never starts with a dot.
        'Lines changed+120Up 100% ·−7 removed',
      ]);
    });

    it('gives the sparkline of the failed share no point for a day without a result', () => {
      // Two days apart, with an idle day between.
      renderView([ran(2 * DAY_MS + HOUR_MS, 'Bash', 4, 1), ran(HOUR_MS, 'Bash', 10, 1)]);
      const points = screen.getByRole('region', { name: 'Tool totals' }).querySelectorAll('.tile')[1]!.querySelectorAll('.sparkline-at');
      expect(Array.from(points, tipOf)).toEqual([expect.stringMatching(/25\.0%$/), expect.stringMatching(/10\.0%$/)]);
    });

    it('compares with nothing when the week before reaches back past the first call', () => {
      renderView(current);
      expect(tiles()).toEqual(['Tool calls34', 'Failed11.8%', 'Calls per prompt1.5Median', 'Lines changed+120−7 removed']);
    });

    it('compares the tool calls alone with a week read without the quality fields', () => {
      renderView([...current, ...earlier, ran(9 * DAY_MS, 'Bash', 1, 0, { format: undefined, promptId: 'older' })]);
      // 34 calls against 6.
      expect(tiles()).toEqual(['Tool calls34Up 467%', 'Failed11.8%', 'Calls per prompt1.5Median', 'Lines changed+120−7 removed']);
    });
  });

  describe('with calls read without the quality fields', () => {
    const covered = (count: number) => Array.from({ length: count }, (_, i) => ran(HOUR_MS + i * 1000, 'Bash', 1, i === 0 ? 1 : 0, { promptId: 'a', skill: 'commit' }));
    const uncovered = ran(2 * HOUR_MS, 'Read', 1, 0, { format: undefined });

    it.each([[99, 'at'], [50, 'over']])('shows no count built on them, with %i covered calls to one, %s the limit', (count) => {
      renderView([...covered(count), uncovered]);
      expect(tiles()).toEqual([`Tool calls${count + 1}`, 'Failed—', 'Calls per prompt—', 'Lines changed—']);
      expect(cells('Tools')).toEqual([
        ['Bash', `${count}`, '—', expect.stringMatching(/^\d\.\d%$/), expect.any(String)],
        ['Read', '1', '—', '—', expect.any(String)],
      ]);
      // Failures neither rank the list nor give their reasons.
      expect(within(card('Tools')).queryByRole('button', { name: 'Failed' })).toBeNull();
      expect(within(card('Tools')).queryByRole('button', { name: '% failed' })).toBeNull();
      expect(within(card('Tools')).getByRole('button', { name: 'Output' })).toBeTruthy();
      expect(bodyRows('Tools')[0]!.hasAttribute('tabindex')).toBe(false);
      expect(cells('Skills and commands')[0]).toEqual(['commit', '—', expect.any(String)]);
      for (const name of ['Shell commands', 'Why calls fail', 'Calls per prompt'])
        expect(card(name).textContent).toBe(`${name}Not recorded for all of this period.`);
    });

    it('counts them with fewer than 1 in 100', () => {
      renderView([...covered(100), uncovered]);
      expect(tiles()[1]).toBe('Failed1.0%');
      expect(cells('Tools')[0]!.slice(0, 4)).toEqual(['Bash', '100', '1', '1.0%']);
      expect(cells('Skills and commands')[0]!.slice(0, 2)).toEqual(['commit', '1']);
      expect(within(card('Why calls fail')).getByRole('listitem').textContent).toBe('Command failed1100%');
      expect(card('Calls per prompt').querySelector('.spread-stats')).toBeTruthy();
    });

    it('has no share without a covered call, and no switch to rank by failed on a phone', () => {
      renderView([uncovered], { phone: true });
      expect(cells('Tools')).toEqual([[expect.stringMatching(/^Read/), '1', '—', '—']]);
      expect(within(card('Tools')).queryByRole('button')).toBeNull();
    });
  });

  describe('the tools list', () => {
    it('lists each tool with its calls, failures, share and output, the most called first', () => {
      renderView(records);
      expect(heads('Tools')).toEqual(['Tool', 'Calls', 'Failed', '% failed', 'Output']);
      expect(cells('Tools')).toEqual([
        ['Read', '20', '0', '0%', formatTokenCount(1000)],
        ['Bash', '10', '1', '10.0%', formatTokenCount(1000)],
        ['Monitor', '4', '3', '75.0%', formatTokenCount(1000)],
      ]);
      // The name sorts nothing.
      expect(within(card('Tools')).queryByRole('button', { name: 'Tool' })).toBeNull();
    });

    it('ranks by the column picked, the bar drawing its figure, in red for failures', () => {
      renderView(records);
      const fills = () => bodyRows('Tools').map(row => row.querySelector('.insight-fill')?.getAttribute('style'));
      expect(fills()).toEqual(['width: 100%;', 'width: 50%;', 'width: 20%;']);
      expect(card('Tools').querySelector('.tool-fill-failed')).toBeNull();

      fireEvent.click(within(card('Tools')).getByRole('button', { name: 'Failed' }));
      expect(names('Tools')).toEqual(['Monitor', 'Bash', 'Read']);
      // Read failed none: it has no bar.
      expect(fills()).toEqual(['width: 100%;', expect.stringContaining('width: 33.3'), undefined]);
      expect(bodyRows('Tools')[0]!.querySelector('.tool-fill-failed')).toBeTruthy();
      expect(within(card('Tools')).getByRole('columnheader', { name: 'Failed' }).getAttribute('aria-sort')).toBe('descending');

      fireEvent.click(within(card('Tools')).getByRole('button', { name: 'Failed' }));
      expect(names('Tools')).toEqual(['Read', 'Bash', 'Monitor']);
      fireEvent.click(within(card('Tools')).getByRole('button', { name: '% failed' }));
      expect(names('Tools')).toEqual(['Monitor', 'Bash', 'Read']);
    });

    it('puts a tool without a share last, whichever way the shares sort', () => {
      // Glob's result has not arrived.
      renderView([...records, ran(HOUR_MS, 'Glob', 1, 0, { context: undefined })]);
      const share = () => within(card('Tools')).getByRole('button', { name: '% failed' });
      fireEvent.click(share());
      expect(names('Tools')).toEqual(['Monitor', 'Bash', 'Read', 'Glob']);
      fireEvent.click(share());
      expect(names('Tools')).toEqual(['Read', 'Bash', 'Monitor', 'Glob']);
    });

    it('says so when no tool was called, with no switch on a phone', () => {
      renderView([rec(HOUR_MS)], { phone: true });
      expect(card('Tools').textContent).toContain('No tool call in this period.');
      expect(within(card('Tools')).queryByRole('table')).toBeNull();
      expect(within(card('Tools')).queryByRole('button')).toBeNull();
    });

    it('gives a tool\'s failures by reason in its row\'s readout, largest first', () => {
      renderView([rec(HOUR_MS, { context: { Bash: back(9) }, errors: { Bash: { blocked: 5, failed: 1, rejected: 2 } }, tools: { Bash: 9 } }), ran(HOUR_MS, 'Read', 1)]);
      const [bash, read] = bodyRows('Tools');
      expect(tipOf(bash!)).toBe('BashBlocked before running5Refused by you2Command failed1');
      expect(read!.hasAttribute('tabindex')).toBe(false);
    });

    it('turns pages of ten, back to the first on another rank', () => {
      renderView(Array.from({ length: 12 }, (_, i) => ran(HOUR_MS, `Tool${String(i).padStart(2, '0')}`, 20 - i, i === 11 ? 1 : 0)));
      expect(card('Tools').textContent).toContain('1–10 of 12');
      fireEvent.click(within(card('Tools')).getByRole('button', { name: 'Next page' }));
      expect(names('Tools')).toEqual(['Tool10', 'Tool11']);
      fireEvent.click(within(card('Tools')).getByRole('button', { name: 'Failed' }));
      expect(names('Tools')[0]).toBe('Tool11');
      expect(card('Tools').textContent).toContain('1–10 of 12');
    });

    it('has a switch of two ranks on a phone, with the output under each name and no bar', () => {
      renderView(records, { phone: true });
      expect(heads('Tools')).toEqual(['Tool', 'Calls', 'Failed', '% failed']);
      expect(cells('Tools')[0]).toEqual([`Read${formatTokenCount(1000)} output`, '20', '0', '0%']);
      expect(card('Tools').querySelector('.insight-track')).toBeNull();
      expect(within(card('Tools')).getAllByRole('button').map(button => button.textContent)).toEqual(['By calls', 'By failed']);
      fireEvent.click(within(card('Tools')).getByRole('button', { name: 'By failed' }));
      expect(names('Tools')).toEqual(['Monitor', 'Bash', 'Read']);
    });
  });

  describe('why calls fail', () => {
    const items = () => within(card('Why calls fail')).getAllByRole('listitem');

    it('gives every reason over all the tools, largest first, with its part of the failures', () => {
      renderView([
        rec(HOUR_MS, { context: { Bash: back(20) }, errors: { Bash: { blocked: 5, failed: 6, invalid: 4, missing: 3 } }, tools: { Bash: 20 } }),
        rec(HOUR_MS, { context: { Read: back(9) }, errors: { Read: { failed: 1, other: 2, rejected: 1, timeout: 2 } }, tools: { Read: 9 } }),
      ]);
      expect(items().map(item => Array.from(item.querySelectorAll('.insight-bar-label, strong, .insight-bar-after'), part => part.textContent))).toEqual([
        ['Command failed', '7', '29%'],
        ['Blocked before running', '5', '21%'],
        ['Wrong input', '4', '17%'],
        ['Not found', '3', '13%'],
        ['Other error', '2', '8%'],
        ['Timed out', '2', '8%'],
        ['Refused by you', '1', '4%'],
      ]);
      // The largest reason fills its track.
      expect(items()[0]!.querySelector('.insight-fill')!.getAttribute('style')).toBe('width: 100%;');
    });

    it('leaves out a reason without a failure, and says when none failed', () => {
      renderView([ran(HOUR_MS, 'Bash', 4, 1)]);
      expect(items().map(item => item.textContent)).toEqual(['Command failed1100%']);
      cleanup();
      renderView([ran(HOUR_MS, 'Bash', 4)]);
      expect(card('Why calls fail').textContent).toBe('Why calls failNo tool call failed in this period.');
    });
  });

  describe('shell commands', () => {
    /** A call of `count` commands of one kind, one per Bash result, `failed` of them failing. */
    const shell = (kind: CommandKind, count: number, failed = 0) => ran(HOUR_MS, 'Bash', count, failed, { commands: { [kind]: count } });

    it('gives each kind with its calls and share of failures, the most run first, none under 20 results', () => {
      renderView([shell('read', 40, 1), shell('check', 30), shell('edit', 25, 5), shell('web', 19, 3)]);
      expect(heads('Shell commands')).toEqual(['Kind', 'Calls', '% failed']);
      expect(cells('Shell commands')).toEqual([
        ['Read files', '40', '2.5%'],
        ['Lint and types', '30', '0%'],
        ['Change files', '25', '20.0%'],
        ['Web requests', '19', '—'],
      ]);
      expect(bodyRows('Shell commands')[2]!.querySelector('.insight-fill')!.getAttribute('style')).toBe('width: 62.5%;');
      expect(within(card('Shell commands')).queryByRole('button')).toBeNull();
    });

    it('names every kind', () => {
      renderView((['build', 'check', 'edit', 'git', 'install', 'other', 'read', 'run', 'system', 'test', 'web'] as const).map(kind => shell(kind, 1)));
      expect(names('Shell commands').sort()).toEqual(['Builds', 'Change files', 'Git', 'Installs', 'Lint and types', 'Other', 'Read files', 'Run programs', 'System', 'Tests', 'Web requests']);
    });
  });

  describe('calls per prompt', () => {
    /** A prompt of `count` calls. */
    const prompt = (id: string, count: number, extra: Partial<UsageRecord> = {}) => Array.from({ length: count }, (_, i) => rec(HOUR_MS + i, { promptId: id, ...extra }));
    const figures = () => Array.from(card('Calls per prompt').querySelectorAll('.spread-stats > span'), figure => figure.textContent);
    const bars = () => Array.from(card('Calls per prompt').querySelectorAll('.spread-band'), band => Array.from(band.querySelectorAll('.spread-bar'), bar => bar.textContent));

    it('gives each band its share of the prompts beside its share of the calls', () => {
      renderView([...prompt('a', 1), ...prompt('b', 2), ...prompt('c', 7)]);
      expect(bars()).toEqual([['33%', '10%'], ['33%', '20%'], ['33%', '70%'], ['', ''], ['', ''], ['', ''], ['', '']]);
      expect(Array.from(card('Calls per prompt').querySelectorAll('.spread-axis span'), label => label.textContent)).toEqual(['1', '2–5', '6–10', '11–25', '26–50', '51–100', '> 100']);
      expect(card('Calls per prompt').querySelector('.legend')!.textContent).toBe('% of prompts% of calls');
      expect(card('Calls per prompt').querySelector('.spread-band .visually-hidden')!.textContent).toBe('1 call: 33% of prompts, 10% of calls');
    });

    it('leaves the percent signs off the bars on a phone', () => {
      renderView([...prompt('a', 1), ...prompt('b', 2), ...prompt('c', 7)], { phone: true });
      expect(bars().slice(0, 3)).toEqual([['33', '10'], ['33', '20'], ['33', '70']]);
    });

    it('gives the 90th percentile from 10 prompts, and the interruptions', () => {
      const many = (count: number) => Array.from({ length: count }, (_, i) => prompt(`p${i}`, i + 1)).flat();
      renderView(many(9));
      expect(figures()).toEqual(['90% under —', 'Interrupted 0 times']);
      cleanup();
      renderView([...many(10), rec(HOUR_MS, { interrupted: true, promptId: 'p0' })]);
      expect(figures()).toEqual(['90% under 9', 'Interrupted 1 time']);
      cleanup();
      renderView([rec(HOUR_MS, { interrupted: true, promptId: 'a' }), rec(HOUR_MS, { interrupted: true, promptId: 'a' }), rec(8 * DAY_MS, { interrupted: true })]);
      // The one of the week before is not of this period.
      expect(figures()).toEqual(['90% under —', 'Interrupted 2 times']);
    });

    it('says so without a prompt, the interruptions still counted', () => {
      renderView([rec(HOUR_MS, { interrupted: true })]);
      expect(card('Calls per prompt').textContent).toBe('Calls per promptInterrupted 1 timeNo prompt in this period.');
    });
  });

  describe('skills and commands', () => {
    /** Ten skills, the two smallest in one same prompt, and a call under none. */
    const skilled = [
      ...Array.from({ length: 8 }, (_, i) => rec(HOUR_MS + i * 1000, { output: 1000 * (10 - i), promptId: `p${i}`, skill: `skill-${i}` })),
      rec(2 * HOUR_MS, { output: 200, promptId: 'shared', skill: 'skill-8' }),
      rec(2 * HOUR_MS, { output: 100, promptId: 'shared', skill: 'skill-9' }),
      rec(3 * HOUR_MS, { output: 100_000, promptId: 'none' }),
    ];

    it('lists the eight largest with their prompts, then the rest as one row and what ran under none', () => {
      renderView(skilled);
      expect(heads('Skills and commands')).toEqual(['Name', 'Prompts', 'Tokens']);
      const rows = cells('Skills and commands');
      expect(rows.map(row => row[0])).toEqual([...Array.from({ length: 8 }, (_, i) => `skill-${i}`), '2 more', 'No skill']);
      expect(rows[0]).toEqual(['skill-0', '1', formatTokenCount(10_000)]);
      // The two rest skills ran in one prompt, and No skill has no number of prompts.
      expect(rows[8]).toEqual(['2 more', '1', formatTokenCount(300)]);
      expect(rows[9]).toEqual(['No skill', '', formatTokenCount(100_000)]);
      expect(bodyRows('Skills and commands')[9]!.querySelector('.insight-track')).toBeNull();
      // 10,000 of 152,300 tokens.
      expect(tipOf(bodyRows('Skills and commands')[0]!)).toBe('skill-0Share of the total7%');
    });

    it('counts in API dollars under that unit', () => {
      renderView(skilled, { unit: 'usd' });
      expect(heads('Skills and commands')).toEqual(['Name', 'Prompts', 'API $']);
      expect(cells('Skills and commands')[0]).toEqual(['skill-0', '1', '$0.20']);
      expect(cells('Skills and commands')[9]).toEqual(['No skill', '', '$2.00']);
    });

    it('says so when no skill or command ran in the period', () => {
      renderView([rec(HOUR_MS)]);
      expect(card('Skills and commands').textContent).toContain('No skill or slash command in this period.');
      expect(within(card('Skills and commands')).queryByRole('table')).toBeNull();
    });
  });

  describe('where output goes', () => {
    const output = [
      rec(HOUR_MS, { output: 4000, thinking: 1000, tools: { Bash: 1 } }),
      rec(2 * HOUR_MS, { output: 1000, tools: {} }),
    ];
    const parts = () => within(card('Where output goes')).getAllByRole('listitem').map(item => item.textContent);

    it('gives the whole and its parts, in tokens', () => {
      renderView(output);
      expect(card('Where output goes').querySelector('.card-head strong')!.textContent).toBe(formatTokenCount(5000));
      expect(parts()).toEqual([`Tool calls${formatTokenCount(3000)}60%`, `Thinking${formatTokenCount(1000)}20%`, `Reply text${formatTokenCount(1000)}20%`]);
    });

    it('gives them at API prices under that unit', () => {
      renderView(output, { unit: 'usd' });
      expect(card('Where output goes').querySelector('.card-head strong')!.textContent).toBe('$0.10');
      expect(parts()).toEqual(['Tool calls$0.0660%', 'Thinking$0.0220%', 'Reply text$0.0220%']);
    });

    it('sizes the parts of the bar by their share, so a period under $1 still fills it', () => {
      renderView(output, { unit: 'usd' });
      const growths = [...card('Where output goes').querySelector('.output-bar')!.children].map(part => Number((part as HTMLElement).style.flexGrow));
      expect(growths).toHaveLength(3);
      expect(growths[0]).toBeCloseTo(60);
      expect(growths[1]).toBeCloseTo(20);
      expect(growths[2]).toBeCloseTo(20);
    });

    it('shows calls stored without tool detail as Untracked', () => {
      renderView([...output, rec(3 * HOUR_MS, { output: 5000 })]);
      expect(parts().at(-1)).toBe(`Untracked${formatTokenCount(5000)}50%`);
    });
  });

  it('counts only the calls that match the filters, on every card', () => {
    const matching = [
      ran(HOUR_MS, 'Grep', 2, 1, { interrupted: true, model: 'claude-haiku-4-5', output: 500, promptId: 'h', skill: 'search' }),
      ran(HOUR_MS, 'PowerShell', 1, 0, { commands: { test: 1 }, model: 'claude-haiku-4-5', output: 0, promptId: 'h', skill: 'search' }),
    ];
    renderView([...records, ran(HOUR_MS, 'Bash', 1, 0, { commands: { git: 1 } }), ...matching], { filter: { models: ['claude-haiku-4-5'] } });
    expect(tiles()[0]).toBe('Tool calls3');
    expect(tiles()[1]).toBe('Failed33.3%');
    expect(names('Tools')).toEqual(['Grep', 'PowerShell']);
    expect(names('Shell commands')).toEqual(['Tests']);
    expect(within(card('Why calls fail')).getByRole('listitem').textContent).toBe('Command failed1100%');
    // One prompt of two calls, in the 2–5 band.
    expect(Array.from(card('Calls per prompt').querySelectorAll('.spread-band .spread-bar.count'), bar => bar.textContent)).toEqual(['', '100%', '', '', '', '', '']);
    expect(card('Calls per prompt').querySelector('.spread-stats')!.textContent).toContain('Interrupted 1 time');
    expect(names('Skills and commands')).toEqual(['search']);
    expect(card('Where output goes').querySelector('.card-head strong')!.textContent).toBe(formatTokenCount(500));
  });
});
