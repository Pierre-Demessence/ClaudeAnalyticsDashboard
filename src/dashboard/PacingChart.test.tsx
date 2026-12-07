import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { WeekPacing } from '@/core/pacing';

import { DAY_MS, WEEK_MS } from '@/core/calibration';
import { PacingChart } from '@/dashboard/PacingChart';
import { TipProvider } from '@/dashboard/Tip';

const TO = Date.parse('2026-10-28T20:00:00Z');
const FROM = TO - WEEK_MS;
const RESTART = FROM + 5.5 * DAY_MS;
const NOW = RESTART + DAY_MS;

const whole: WeekPacing = {
  from: FROM,
  points: [{ at: FROM, percent: 0 }, { at: FROM + DAY_MS, percent: 20 }, { at: NOW, percent: 50 }],
  to: TO,
};
const restarted: WeekPacing = {
  earlier: [{ plan: 'pro', points: [{ at: FROM, percent: 0 }, { at: FROM + 2 * DAY_MS, percent: 100 }] }],
  from: FROM,
  points: [{ at: RESTART, percent: 0 }, { at: NOW, percent: 5 }],
  restart: { at: RESTART, plan: 'max5', previousPlan: 'pro' },
  to: TO,
};

function renderChart(pacing: WeekPacing, usedNow: number) {
  return render(<TipProvider><PacingChart now={NOW} pacing={pacing} usedNow={usedNow} /></TipProvider>);
}

/** The x of a point of a polyline, by index. */
const pointOf = (line: Element, i: number) => line.getAttribute('points')!.split(' ')[i]!.split(',').map(Number) as [number, number];

describe('pacing chart', () => {
  afterEach(cleanup);

  it('draws nothing of a restart for a week that never restarted', () => {
    const { container } = renderChart(whole, 50);
    expect(container.querySelector('.pacing-earlier')).toBeNull();
    expect(container.querySelector('.pacing-restart')).toBeNull();
    expect(container.querySelector('.legend-earlier')).toBeNull();
    const even = container.querySelector('.pacing-even')!;
    expect(Number(even.getAttribute('x1'))).toBe(Number(pointOf(container.querySelector('.pacing-actual')!, 0)[0]));
  });

  describe('after a plan change', () => {
    it('draws the earlier part as its own line, with a legend entry', () => {
      const { container, getByText } = renderChart(restarted, 5);
      const earlier = container.querySelector('.pacing-earlier')!;
      expect(earlier.tagName).toBe('polyline');
      expect(earlier.getAttribute('points')!.split(' ')).toHaveLength(2);
      expect(container.querySelector('.legend-earlier')).not.toBeNull();
      expect(getByText('before the plan change')).toBeTruthy();
    });

    it('labels the restart with the new plan and the time', () => {
      const { container } = renderChart(restarted, 5);
      expect(container.querySelector('.pacing-restart')).not.toBeNull();
      expect(container.textContent).toMatch(/Max from \w{3} \d{2}:\d{2}/);
    });

    it('starts the actual line and the even pace at the restart, at 0%', () => {
      const { container } = renderChart(restarted, 5);
      const restartX = Number(container.querySelector('.pacing-restart')!.getAttribute('x1'));
      const [firstX, firstY] = pointOf(container.querySelector('.pacing-actual')!, 0);
      expect(firstX).toBe(restartX);
      const even = container.querySelector('.pacing-even')!;
      expect(Number(even.getAttribute('x1'))).toBe(restartX);
      // 0% sits on the bottom of the plot.
      expect(firstY).toBe(Number(even.getAttribute('y1')));
      expect(firstY).toBe(240);
    });
  });

  describe('after a reset without a plan change', () => {
    it('says the usage was reset and names the earlier part accordingly', () => {
      const reset: WeekPacing = { ...restarted, restart: { at: RESTART, plan: 'pro', previousPlan: 'pro' } };
      const { container, getByText } = renderChart(reset, 5);
      expect(container.textContent).toMatch(/free reset \w{3} \d{2}:\d{2}/);
      expect(getByText('before the free reset')).toBeTruthy();
    });
  });

  describe('the actual label near the limit', () => {
    const valueLabel = (container: HTMLElement) => [...container.querySelectorAll('text.pacing-value')].find(t => t.textContent?.startsWith('actual'))!;
    const limitLabel = (container: HTMLElement) => [...container.querySelectorAll('text')].find(t => t.textContent === 'limit')!;

    it('drops under the dot early in the week, clear of the "limit" text', () => {
      const early: WeekPacing = { from: FROM, points: [{ at: FROM, percent: 0 }, { at: FROM + DAY_MS / 2, percent: 99.6 }], to: TO };
      const { container } = render(<TipProvider><PacingChart now={FROM + DAY_MS / 2} pacing={early} usedNow={99.6} /></TipProvider>);
      const label = valueLabel(container);
      expect(label.textContent).toBe('actual 99.6%');
      expect(label.getAttribute('text-anchor')).toBe('start');
      expect(Number(label.getAttribute('y'))).toBeGreaterThan(Number(container.querySelector('.pacing-dot')!.getAttribute('cy')));
    });

    it('stays above the dot, left of it, later in the week', () => {
      const late: WeekPacing = { from: FROM, points: [{ at: FROM, percent: 0 }, { at: NOW, percent: 99.6 }], to: TO };
      const { container } = renderChart(late, 99.6);
      const label = valueLabel(container);
      expect(label.getAttribute('text-anchor')).toBe('end');
      expect(Number(label.getAttribute('y'))).toBeLessThan(Number(container.querySelector('.pacing-dot')!.getAttribute('cy')));
      expect(Number(label.getAttribute('x'))).toBeLessThan(Number(limitLabel(container).getAttribute('x')) - 30);
    });
  });

  describe('the day axis', () => {
    // A week from a Sunday afternoon, local time, away from any daylight-saving change.
    const from = new Date(2026, 10, 8, 17, 11).getTime();
    const week: WeekPacing = { from, points: [{ at: from, percent: 0 }, { at: from + 1.5 * DAY_MS, percent: 30 }], to: from + WEEK_MS };
    const draw = () => render(<TipProvider><PacingChart now={from + 1.5 * DAY_MS} pacing={week} usedNow={30} /></TipProvider>).container;

    it('ticks each local midnight inside the window', () => {
      const ticks = [...draw().querySelectorAll('.pacing-day-tick')].map(t => Number(t.getAttribute('x1')));
      expect(ticks).toHaveLength(7);
      // The first midnight is 6 h 49 min after the start, of a 7-day plot 886 units wide.
      expect(ticks[0]).toBeCloseTo(44 + (6 + 49 / 60) / (7 * 24) * 886, 5);
    });

    it('keeps the ticks on midnight across a daylight-saving change', () => {
      // The last Sunday of October, when Europe's clocks go back; elsewhere a plain week.
      const start = new Date(2026, 9, 21, 17, 11).getTime();
      const span: WeekPacing = { from: start, points: [{ at: start, percent: 0 }], to: start + WEEK_MS };
      const { container } = render(<TipProvider><PacingChart now={start + DAY_MS} pacing={span} usedNow={10} /></TipProvider>);
      const ticks = [...container.querySelectorAll('.pacing-day-tick')].map(t => start + (Number(t.getAttribute('x1')) - 44) / 886 * WEEK_MS);
      expect(ticks).toHaveLength(7);
      for (const at of ticks) {
        const date = new Date(Math.round(at / 60_000) * 60_000);
        expect([date.getHours(), date.getMinutes()]).toEqual([0, 0]);
      }
    });

    it('names every whole day on the narrowest chart', () => {
      const original = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class {
        callback: (entries: { contentRect: { width: number } }[]) => void;

        constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
          this.callback = callback;
        }

        disconnect() {}
        observe() {
          this.callback([{ contentRect: { width: 280 } }]);
        }

        unobserve() {}
      } as unknown as typeof ResizeObserver;
      try {
        const labels = [...draw().querySelectorAll('text.pacing-axis')].map(t => t.textContent).filter(text => !text?.endsWith('%'));
        expect(labels).toEqual(expect.arrayContaining(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']));
      }
      finally {
        globalThis.ResizeObserver = original;
      }
    });

    it('centers each weekday on its calendar day', () => {
      const container = draw();
      const ticks = [...container.querySelectorAll('.pacing-day-tick')].map(t => Number(t.getAttribute('x1')));
      const labelX = (day: string) => Number([...container.querySelectorAll('text.pacing-axis')].find(t => t.textContent === day)!.getAttribute('x'));
      expect(labelX('Mon')).toBeCloseTo((ticks[0]! + ticks[1]!) / 2, 5);
      expect(labelX('Sat')).toBeCloseTo((ticks[5]! + ticks[6]!) / 2, 5);
    });
  });

  describe('the restart label', () => {
    const restartLabel = (container: HTMLElement) => [...container.querySelectorAll('text')].find(t => t.textContent?.startsWith('Max from'))!;

    it('sits on the side of its line away from now when now is close', () => {
      const { container } = render(<TipProvider><PacingChart now={RESTART + DAY_MS / 12} pacing={restarted} usedNow={2} /></TipProvider>);
      const restartX = Number(container.querySelector('.pacing-restart')!.getAttribute('x1'));
      const label = restartLabel(container);
      expect(label.getAttribute('text-anchor')).toBe('end');
      expect(Number(label.getAttribute('x'))).toBeLessThan(restartX);
    });

    it('stays above the plot, where the now line does not reach', () => {
      const { container } = renderChart(restarted, 5);
      const nowTop = Number(container.querySelector('.pacing-now')!.getAttribute('y1'));
      expect(Number(restartLabel(container).getAttribute('y'))).toBeLessThan(nowTop - 4);
    });
  });

  describe('the labels at the right edge', () => {
    // The forecast % is a value label: the axis has a "100%" of its own.
    const textY = (container: HTMLElement, text: string, selector = 'text') => Number([...container.querySelectorAll(selector)].find(t => t.textContent === text)!.getAttribute('y'));
    const forecast = (median: number) => ({ high: median + 4, low: median - 4, median, method: 'trend' as const });

    it('stacks "limit", "even pace" and the forecast % in the right margin, a line apart', () => {
      for (const median of [60, 92, 97, 100, 103, 110]) {
        const { container } = render(<TipProvider><PacingChart forecast={forecast(median)} now={NOW} pacing={restarted} usedNow={5} /></TipProvider>);
        const ys = [textY(container, 'limit'), textY(container, 'even pace'), textY(container, `${median}%`, 'text.pacing-value')].sort((a, b) => a - b);
        expect(ys[1]! - ys[0]!).toBeGreaterThanOrEqual(14);
        expect(ys[2]! - ys[1]!).toBeGreaterThanOrEqual(14);
        for (const text of ['limit', 'even pace'])
          expect(Number([...container.querySelectorAll('text')].find(t => t.textContent === text)!.getAttribute('x'))).toBeGreaterThan(1000 - 70);
        cleanup();
      }
    });
  });

  it('draws as wide as its box, so the text keeps its size', () => {
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      callback: (entries: { contentRect: { width: number } }[]) => void;

      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        this.callback = callback;
      }

      disconnect() {}
      observe() {
        this.callback([{ contentRect: { width: 360 } }]);
      }

      unobserve() {}
    } as unknown as typeof ResizeObserver;
    try {
      const { container } = renderChart(whole, 50);
      expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 360 280');
      expect(Number(container.querySelector('.pacing-limit')!.getAttribute('x2'))).toBe(360 - 70);
    }
    finally {
      globalThis.ResizeObserver = original;
    }
  });
});
