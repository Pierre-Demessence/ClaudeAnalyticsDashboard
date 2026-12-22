import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Summary } from '@/dashboard/api';

import { WEEK_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { Calibration } from '@/dashboard/Calibration';
import { toLocalInput } from '@/dashboard/planPeriods';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();
const DAY = 86_400_000;
const RESET = new Date(NOW + 2 * DAY).toISOString();

function summary(overrides: Partial<Summary> = {}): Summary {
  return {
    ...buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [],
      records: [],
      snapshots: [{ source: 'endpoint', ts: new Date(NOW).toISOString(), weekly: 30, weeklyResetsAt: RESET }],
      timeZone: 'UTC',
    }),
    status: { endpointResult: 'ok' },
    ...overrides,
  };
}

/** Weekly windows ending 1..n weeks ago, each with a reading of `weekly(i)` % over $100 of usage. No usage offer: the windows follow the real clock and would fall in one. */
function driftSummary(weekly: (i: number) => number, weeks = 6): Summary {
  const resetOf = (i: number) => NOW - i * WEEK_MS + DAY;
  // One more record, a week before the oldest window: the windows must not start before the first message.
  const records = Array.from({ length: weeks + 2 }, (_, i) => ({
    cacheRead: 0,
    cacheWrite1h: 0,
    cacheWrite5m: 0,
    input: 0,
    key: `k${i}`,
    model: 'claude-opus-5-5',
    // $100 of Opus 5.5 output, a day before each reset.
    output: 5_000_000,
    project: 'p',
    ts: new Date(resetOf(i) - (i === weeks + 1 ? 9 : 2) * DAY).toISOString(),
  }));
  const snapshots = Array.from({ length: weeks }, (_, n) => {
    const i = weeks - n;
    return { source: 'endpoint' as const, ts: new Date(resetOf(i) - DAY + 3_600_000).toISOString(), weekly: weekly(i), weeklyResetsAt: new Date(resetOf(i)).toISOString() };
  });
  return { ...buildSummary({ endpointEnabled: true, now: NOW, offers: [], planHistory: [], records, snapshots, timeZone: 'UTC' }), status: {} };
}

function renderTab(data = summary(), busy = false) {
  const props = {
    busy,
    onAddReading: vi.fn(async (_reading: unknown) => {}),
    onDeleteReading: vi.fn(async (_ts: string) => {}),
    onSaveSettings: vi.fn(async (_settings: unknown) => true),
    summary: data,
  };
  render(<TipProvider><Calibration {...props} /></TipProvider>);
  return props;
}

describe('calibration tab', () => {
  // Testing Library only cleans up automatically with Vitest globals, which this project does not use.
  afterEach(cleanup);

  it('shows the model ratios between the fit and the readings', () => {
    renderTab();
    const headings = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
    expect(headings.indexOf('Model ratios')).toBeGreaterThan(headings.indexOf('Calibration'));
    expect(headings.indexOf('Model ratios')).toBeLessThan(headings.indexOf('Readings'));
  });

  describe('empty states', () => {
    it('shows the drift and fit empty states and keeps the form', () => {
      renderTab();
      expect(screen.getByText(/No weekly window with a reading of 10%/)).toBeTruthy();
      expect(screen.getByText(/Needs at least 3 readings/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add reading' })).toBeTruthy();
    });

    it('shows only the form when there is no reading at all', () => {
      renderTab(summary({ limits: { drift: [], readings: [], readingsPerPeriod: [] } }));
      expect(screen.queryByRole('table', { name: '' })?.closest('.readings-table')).toBeNull();
      expect(screen.queryByText(/^\d+ readings?$/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Add reading' })).toBeTruthy();
    });
  });

  describe('fit', () => {
    const fit = { from: new Date(NOW - 5 * DAY).toISOString(), k: 0.1, n: 6, rmse: 1 };

    it('says where a borrowed fit comes from, and keeps quiet about an own one', () => {
      renderTab(summary({ calibration: { ...fit, borrowedFrom: 'pro' }, fiveHourCalibration: { ...fit, borrowedFrom: 'pro' }, plan: 'max5' }));
      expect(screen.getByText(/Borrowed from your Pro readings.*\(Max is 5× Pro\).*until Max has 3 readings of 5% or more, so the projections are rough/)).toBeTruthy();
      expect(screen.getByText(/per \$100, ±1\.0 pts \(from Pro\)/)).toBeTruthy();
      cleanup();
      renderTab(summary({ calibration: fit, fiveHourCalibration: fit }));
      expect(screen.queryByText(/Borrowed from/)).toBeNull();
      expect(screen.queryByText(/\(from /)).toBeNull();
    });

    it('names the older price a new model is counted at, once per model, and keeps $0 for one without any', () => {
      renderTab();
      expect(screen.queryByText(/No price for/)).toBeNull();
      cleanup();
      renderTab(summary({
        borrowedPrices: [{ model: 'claude-opus-5-7', pricedAs: 'claude-opus-5' }, { model: 'claude-opus-5-7-20270301', pricedAs: 'claude-opus-5' }],
        unknownModels: ['claude-mystery-1'],
      }));
      expect(screen.getAllByText('No price for Opus 5.7 yet: counted as Opus 5.')).toHaveLength(1);
      expect(screen.getByText('No price for claude-mystery-1: counted as $0.')).toBeTruthy();
    });

    it('shows the fit of the current week under the pooled one, only when it has one', () => {
      const base = summary();
      const own = { ...fit, k: 0.123, n: 3, rmse: 0.4 };
      renderTab({ ...base, calibration: fit, current: { ...base.current!, weekCalibration: own } });
      const dt = screen.getByText('This week');
      expect(dt.nextElementSibling!.textContent).toBe('12.3% per $100, ±0.4 pts');
      cleanup();
      renderTab({ ...base, calibration: fit, current: { ...base.current!, weekCalibration: undefined } });
      expect(screen.queryByText('This week')).toBeNull();
    });

    it.each([['with a fit', fit], ['without a fit', undefined]])('shows the usage offer running, with its end, and no row without one, %s', (_, calibration) => {
      renderTab(summary({ calibration, offer: { multiplier: 2, to: new Date(2027, 0, 4, 1).toISOString() } }));
      expect(screen.getByText('Offer').nextElementSibling!.textContent).toBe('2× usage until 4 Jan, 01:00');
      cleanup();
      renderTab(summary({ calibration, offer: undefined }));
      expect(screen.queryByText('Offer')).toBeNull();
    });

    it('shows the figure per $100 and the typical error as tiles, with the facts under them', () => {
      renderTab(summary({ calibration: { ...fit, k: 0.084, n: 38, rmse: 2.1 }, fiveHourCalibration: { ...fit, k: 0.12, rmse: 3 }, plan: 'max5' }));
      expect(screen.getByText('Max plan')).toBeTruthy();
      expect(screen.getByText('Per $100').closest('.tile')!.textContent).toContain('8.4%');
      expect(screen.getByText('Typical error').closest('.tile')!.textContent).toContain('±2.1');
      expect(screen.getByText(/^38, last \d+ weeks?$/)).toBeTruthy();
      expect(screen.getByText('12.0% per $100, ±3.0 pts')).toBeTruthy();
      expect(screen.getByText('readings of 5% or more')).toBeTruthy();
    });
  });

  describe('limit drift', () => {
    it('marks a week far from the usual ratio, names the line and warns of a shift', () => {
      // 6 completed weeks at 10% per $100, the last 2 at 20%.
      const { container } = render(<TipProvider><Calibration {...{ busy: false, onAddReading: vi.fn(), onDeleteReading: vi.fn(), onSaveSettings: vi.fn(), summary: driftSummary(i => (i <= 2 ? 20 : 10)) }} /></TipProvider>);
      expect(container.querySelectorAll('.drift-dot.off')).toHaveLength(2);
      expect(container.querySelectorAll('.drift-col')).toHaveLength(6);
      expect(screen.getByText(/usual 10\.0%/)).toBeTruthy();
      expect(screen.getByText(/costs 100% more of the limit/)).toBeTruthy();
      expect(screen.getByText('more than 15% off')).toBeTruthy();
    });

    it('says in the tip of a week in a usage offer that it counts at the normal rate, and in no other', () => {
      const data = driftSummary(() => 10, 2);
      const drift = data.limits.drift.map((w, i) => (i === 1 ? { ...w, offer: 2 } : { ...w, offer: undefined }));
      const { container } = render(<TipProvider><Calibration {...{ busy: false, onAddReading: vi.fn(), onDeleteReading: vi.fn(), onSaveSettings: vi.fn(), summary: { ...data, limits: { ...data.limits, drift } } }} /></TipProvider>);
      const bars = container.querySelectorAll('.drift-col');
      fireEvent.focus(bars[0]!);
      expect(screen.getByRole('tooltip').textContent).not.toContain('usage, counted');
      fireEvent.blur(bars[0]!);
      fireEvent.focus(bars[1]!);
      expect(screen.getByRole('tooltip').textContent).toContain('2× usage, counted at the normal rate');
    });

    it('says in the tip of a week that restarted where its count begins', () => {
      const data = driftSummary(() => 10, 2);
      const drift = data.limits.drift.map((w, i) => (i === 1 ? { ...w, from: new Date(NOW - DAY).toISOString() } : w));
      const { container } = render(<TipProvider><Calibration {...{ busy: false, onAddReading: vi.fn(), onDeleteReading: vi.fn(), onSaveSettings: vi.fn(), summary: { ...data, limits: { ...data.limits, drift } } }} /></TipProvider>);
      const bars = container.querySelectorAll('.drift-col');
      fireEvent.focus(bars[0]!);
      expect(screen.getByRole('tooltip').textContent).not.toContain('Counted from');
      fireEvent.blur(bars[0]!);
      fireEvent.focus(bars[1]!);
      expect(screen.getByRole('tooltip').textContent).toMatch(/Counted from .*: the week restarted/);
    });

    it('draws the bars without a usual line while there are fewer than 3 completed weeks', () => {
      const { container } = render(<TipProvider><Calibration {...{ busy: false, onAddReading: vi.fn(), onDeleteReading: vi.fn(), onSaveSettings: vi.fn(), summary: driftSummary(() => 10, 2) }} /></TipProvider>);
      expect(container.querySelectorAll('.drift-col')).toHaveLength(2);
      expect(container.querySelector('.drift-usual')).toBeNull();
      expect(container.querySelector('.drift-band')).toBeNull();
      expect(container.querySelector('.drift-stem')).toBeNull();
      expect(screen.getByText(/Drift needs 3 completed weeks/)).toBeTruthy();
    });
  });

  describe('readings', () => {
    function manualSummary(count: number) {
      const readings = Array.from({ length: count }, (_, i) => ({
        claudeCodeShare: i === 0 ? 80 : undefined,
        source: i === 0 ? 'manual' as const : 'endpoint' as const,
        ts: new Date(NOW - i * 3_600_000).toISOString(),
        weekly: 30,
        weeklyResetsAt: RESET,
      }));
      return summary({ limits: { ...summary().limits, readings } });
    }

    it('shows 10 rows, then 20 more, and the share or a dash', () => {
      renderTab(manualSummary(45));
      const rows = () => within(screen.getAllByRole('table')[0]!).getAllByRole('row').length - 1;
      expect(rows()).toBe(10);
      expect(screen.getByText('45 readings')).toBeTruthy();
      expect(screen.getByText('80%')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(rows()).toBe(30);
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(rows()).toBe(45);
      expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    });

    it('leaves out the source and share columns when every reading reads alike', () => {
      const readings = Array.from({ length: 3 }, (_, i) => ({
        claudeCodeShare: 100,
        source: 'endpoint' as const,
        ts: new Date(NOW - i * 3_600_000).toISOString(),
        weekly: 30 + i,
        weeklyResetsAt: RESET,
      }));
      renderTab(summary({ limits: { ...summary().limits, readings } }));
      const heads = within(screen.getAllByRole('table')[0]!).getAllByRole('columnheader').map(head => head.textContent);
      expect(heads).toEqual(['Time', 'Weekly', '5-hour', 'Actions']);
    });

    it('shows the weekly and 5-hour cells with at most one decimal, and a whole old reading whole', () => {
      const readings = [
        { fiveHour: 40.3, source: 'endpoint' as const, ts: new Date(NOW).toISOString(), weekly: 22.6, weeklyResetsAt: RESET },
        { fiveHour: 41, source: 'endpoint' as const, ts: new Date(NOW - 3_600_000).toISOString(), weekly: 23, weeklyResetsAt: RESET },
        { source: 'endpoint' as const, ts: new Date(NOW - 7_200_000).toISOString(), weekly: 20, weeklyResetsAt: RESET },
      ];
      renderTab(summary({ limits: { ...summary().limits, readings } }));
      const rows = within(screen.getAllByRole('table')[0]!).getAllByRole('row').slice(1);
      const cells = rows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));
      expect(cells.map(row => row.slice(1, 3))).toEqual([['22.6%', '40.3%'], ['23%', '41%'], ['20%', '—']]);
    });

    it('keeps the source and share columns when readings differ', () => {
      renderTab(manualSummary(3));
      const heads = within(screen.getAllByRole('table')[0]!).getAllByRole('columnheader').map(head => head.textContent);
      expect(heads).toEqual(['Time', 'Source', 'Weekly', '5-hour', 'Claude Code share', 'Actions']);
    });

    describe('model cap column', () => {
      const reading = (i: number, cap?: number) => ({
        ...(cap === undefined ? {} : { modelCaps: [{ allowance: 50, model: 'Fable', percent: cap }] }),
        claudeCodeShare: 100,
        source: 'endpoint' as const,
        ts: new Date(NOW - i * 3_600_000).toISOString(),
        weekly: 30 + i,
        weeklyResetsAt: RESET,
      });
      const tableOf = (readings: ReturnType<typeof reading>[]) => {
        renderTab(summary({ limits: { ...summary().limits, readings } }));
        const table = within(screen.getAllByRole('table')[0]!);
        return {
          cells: table.getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent)),
          heads: table.getAllByRole('columnheader').map(head => head.textContent),
        };
      };

      it('names a column after the model, with a dash for a reading without it and one decimal for a fine one', () => {
        const { cells, heads } = tableOf([reading(0, 6.4), reading(1, 6.1), reading(2, 6), reading(3)]);
        expect(heads).toEqual(['Time', 'Weekly', 'Fable cap', '5-hour', 'Actions']);
        expect(cells.map(row => row[2])).toEqual(['6.4%', '6.1%', '6%', '—']);
      });

      it('leaves the column out when every reading reads alike', () => {
        const { heads } = tableOf([reading(0, 6), reading(1, 6)]);
        expect(heads).not.toContain('Fable cap');
      });

      it('leaves the column out when no reading has a cap', () => {
        const { heads } = tableOf([reading(0), reading(1)]);
        expect(heads).not.toContain('Fable cap');
      });
    });

    it('deletes only a manual reading, after confirming', () => {
      const { onDeleteReading } = renderTab(manualSummary(3));
      expect(screen.getAllByRole('button', { name: /^Delete the manual reading/ })).toHaveLength(1);
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
      fireEvent.click(screen.getByRole('button', { name: /^Delete the manual reading/ }));
      expect(onDeleteReading).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /^Delete the manual reading/ }));
      expect(onDeleteReading).toHaveBeenCalledWith(new Date(NOW).toISOString());
      confirm.mockRestore();
    });

    it('submits a manual reading with a share and the current reset prefilled', () => {
      const { onAddReading } = renderTab();
      fireEvent.change(screen.getByLabelText('Weekly %'), { target: { value: '44' } });
      fireEvent.change(screen.getByLabelText('5-hour % (optional)'), { target: { value: '12' } });
      fireEvent.change(screen.getByLabelText('Claude Code share % (optional)'), { target: { value: '85' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add reading' }));
      expect(onAddReading).toHaveBeenCalledWith({
        claudeCodeShare: 85,
        fiveHour: 12,
        weekly: 44,
        weeklyResetsAt: new Date(Math.floor(Date.parse(RESET) / 60_000) * 60_000).toISOString(),
      });
    });
  });

  describe('collection', () => {
    it('lists the collection lines in the Calibration card, after the fit, with no Collection card', () => {
      const fit = { from: new Date(NOW - 5 * DAY).toISOString(), k: 0.1, n: 6, rmse: 1 };
      renderTab(summary({ calibration: fit, status: { endpointResult: 'ok', messages: 12 } }));
      expect(screen.queryByRole('heading', { name: 'Collection' })).toBeNull();
      expect(screen.getAllByRole('heading', { name: 'Calibration' })).toHaveLength(1);
      const card = screen.getByRole('heading', { name: 'Calibration' }).closest('section')!;
      const text = card.textContent!;
      expect(text.indexOf('Per $100')).toBeLessThan(text.indexOf('Readings used'));
      expect(text.indexOf('Readings used')).toBeLessThan(text.indexOf('Usage endpoint'));
      expect(within(card).getByText('Messages imported')).toBeTruthy();
    });

    it('keeps the collection lines when the fit has too few readings', () => {
      renderTab();
      const card = screen.getByRole('heading', { name: 'Calibration' }).closest('section')!;
      expect(within(card).getByText(/Needs at least 3 readings/)).toBeTruthy();
      expect(within(card).getByText('Usage endpoint')).toBeTruthy();
    });

    it('gives the readings card a row of its own, beside no other card', () => {
      renderTab();
      const readings = screen.getByRole('heading', { name: 'Readings' }).closest('section')!;
      expect(readings.closest('.card-grid')).toBeNull();
    });

    it('shows a failed run as a notice, and malformed lines only when there are some', () => {
      renderTab(summary({ status: { endpointResult: 'http-429', lastError: 'EACCES', malformedLines: 3, messages: 31_204 } }));
      expect(screen.getByText(/Last run failed: EACCES/)).toBeTruthy();
      expect(screen.getByText(/rate limited/)).toBeTruthy();
      expect(screen.getByText('Malformed lines')).toBeTruthy();
      expect(screen.getByText('31,204')).toBeTruthy();
    });

    it('leaves out the notice and the malformed lines when there are none', () => {
      renderTab();
      expect(screen.queryByText(/Last run failed/)).toBeNull();
      expect(screen.queryByText('Malformed lines')).toBeNull();
    });
  });

  describe('plan history', () => {
    const history = [
      { from: new Date(0).toISOString(), plan: 'pro' as const, source: 'manual' as const },
      { from: '2026-01-01T00:00:00.000Z', plan: 'max5' as const, source: 'detected' as const },
    ];
    const planTable = () => screen.getAllByRole('table').at(-1)!;
    const withHistory = () => summary({ limits: { ...summary().limits, readingsPerPeriod: [12, 1486] }, plan: 'max5', planHistory: history });

    it('lists periods newest first with the current one marked, until, source and readings', () => {
      renderTab(withHistory());
      const rows = within(screen.getAllByRole('table').at(-1)!).getAllByRole('row').slice(1);
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText('current')).toBeTruthy();
      expect(rows[0]!.textContent).toContain('Max');
      expect(rows[0]!.textContent).toContain('now');
      expect(rows[0]!.textContent).toContain('1,486');
      expect(rows[1]!.textContent).toContain('the start');
      expect(rows[1]!.textContent).toContain('Pro');
    });

    it('leaves out the source column when every period has the same one', () => {
      renderTab(summary({ plan: 'max5', planHistory: history.map(period => ({ ...period, source: 'manual' as const })) }));
      expect(within(planTable()).queryByText('Source')).toBeNull();
      cleanup();
      renderTab(withHistory());
      expect(within(planTable()).getByText('Source')).toBeTruthy();
    });

    it('removes a period', () => {
      const { onSaveSettings } = renderTab(withHistory());
      fireEvent.click(screen.getByRole('button', { name: /^Remove Pro/ }));
      expect(onSaveSettings).toHaveBeenCalledWith({ planHistory: [history[1]] });
    });

    it('edits the start of a period, which becomes manual, and keeps the history in order', () => {
      const { onSaveSettings } = renderTab(withHistory());
      const edit = screen.getByRole('button', { name: /^Edit the start of Max/ });
      fireEvent.click(edit);
      // A browser runs the click's default action after React renders: the Edit button must not have become Save.
      expect(edit.isConnected).toBe(false);
      const input = screen.getByLabelText('Start of Max') as HTMLInputElement;
      expect(input.value).toBe(toLocalInput(history[1]!.from));
      fireEvent.change(input, { target: { value: '2025-12-20T09:30' } });
      fireEvent.click(within(planTable()).getByRole('button', { name: 'Save' }));
      expect(onSaveSettings).toHaveBeenCalledWith({ planHistory: [history[0], { from: new Date('2025-12-20T09:30').toISOString(), plan: 'max5', source: 'manual' }] });
    });

    it('keeps the edit open when the save fails, and closes it once saved', async () => {
      const props = renderTab(withHistory());
      props.onSaveSettings.mockResolvedValueOnce(false);
      fireEvent.click(screen.getByRole('button', { name: /^Edit the start of Max/ }));
      fireEvent.change(screen.getByLabelText('Start of Max'), { target: { value: '2025-12-20T09:30' } });
      fireEvent.click(within(planTable()).getByRole('button', { name: 'Save' }));
      await act(async () => {});
      expect((screen.getByLabelText('Start of Max') as HTMLInputElement).value).toBe('2025-12-20T09:30');
      fireEvent.click(within(planTable()).getByRole('button', { name: 'Save' }));
      await act(async () => {});
      expect(screen.queryByLabelText('Start of Max')).toBeNull();
    });

    it('refuses a start another period already has, and cancels the edit', () => {
      renderTab(withHistory());
      fireEvent.click(screen.getByRole('button', { name: /^Edit the start of Max/ }));
      fireEvent.change(screen.getByLabelText('Start of Max'), { target: { value: toLocalInput(history[0]!.from) } });
      expect((within(planTable()).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByLabelText('Start of Max')).toBeNull();
    });

    it('shows the assumed plan as one row without Remove when there is no history', () => {
      renderTab();
      const rows = within(screen.getAllByRole('table').at(-1)!).getAllByRole('row').slice(1);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.textContent).toContain('assumed');
      expect(within(rows[0]!).queryByRole('button')).toBeNull();
    });

    it('adds a past period', () => {
      const { onSaveSettings } = renderTab(withHistory());
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-01' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set plan' }));
      const { planHistory } = onSaveSettings.mock.calls[0]![0] as { planHistory: { from: string }[] };
      expect(planHistory).toHaveLength(3);
      expect(planHistory.at(-1)!.from).toBe(new Date('2026-03-01T00:00').toISOString());
    });
  });
});
