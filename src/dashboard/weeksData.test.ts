import { describe, expect, it } from 'vitest';

import type { FitWeek, PlanFitInput } from '@/core/planFit';
import type { WeekPart, WeekRow } from '@/core/weekHistory';

import { chartBars } from '@/dashboard/plansData';
import { barDate, dayHeaders, formatWeekRange, heatBounds, heatLegend, heatLevel, labelStep, listUncappedText, partLabels, partLayout, partTip, partUncapped, percentText, projectsText, resetText, restartLines, restartText, restartTip, sessionsFlag, uncappedMedian, uncappedOf, uncappedText, unusedShareText, weeksSpan } from '@/dashboard/weeksData';

function week(extra: Partial<WeekRow> = {}): WeekRow {
  return { blockedSessions: 0, cappedSessions: 0, cost: 0, days: [], end: '2026-10-08T05:00:00.000Z', messages: 0, projectCount: 0, projects: [], sessions: 0, source: 'reading', start: '2026-10-01T05:00:00.000Z', ...extra };
}

describe('heat levels', () => {
  const bounds = heatBounds([week({ days: [100, 20, null] }), week({ days: [0, 50, 10] })]);

  it('splits the costliest day in five equal steps', () => {
    expect(bounds).toEqual([20, 40, 60, 80]);
  });

  it('puts a cost in its step, and no cost in level 0', () => {
    expect([0, 5, 20, 59, 60, 100].map(cost => heatLevel(cost, bounds))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('has no steps before any cost', () => {
    expect(heatBounds([week({ days: [0, null] })])).toEqual([]);
    expect(heatLegend([])).toEqual([]);
  });

  it('writes the legend from the steps', () => {
    expect(heatLegend(bounds)).toEqual(['under $20', '$20–40', '$40–60', '$60–80', '$80 and up']);
  });
});

describe('labels', () => {
  it('writes the range from the local days of the reset', () => {
    // Paris is UTC+2: the window starts Thursday 07:00 local.
    expect(formatWeekRange(week(), 'Europe/Paris')).toBe('Thu 1 Oct → Thu 8 Oct');
  });

  it('writes the reset weekday and time', () => {
    expect(resetText('2026-10-01T05:00:00.000Z', 'Europe/Paris')).toBe('Thu 07:00');
  });

  it('starts the day headers at the reset weekday', () => {
    expect(dayHeaders('2026-10-01T05:00:00.000Z', 'Europe/Paris')).toEqual(['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed']);
  });

  it('marks an estimated percent with ~ and a missing one with a dash', () => {
    expect(percentText(week({ percent: 47.4 }))).toBe('47%');
    expect(percentText(week({ percent: 47.4, percentEstimated: true }))).toBe('~47%');
    expect(percentText(week())).toBe('–');
  });

  it('shows a week\'s % on its own plan', () => {
    // A Pro week at its limit, now on Max.
    const pro = week({ percent: 20, plan: 'pro', planPercent: 100 });
    expect(percentText(pro)).toBe('100%');
    expect(percentText({ ...pro, percentEstimated: true })).toBe('~100%');
    // A restarted week has no plan of its own: its parts add up on the current plan.
    expect(percentText(week({ percent: 29 }))).toBe('29%');
  });

  it('shows up to two project names, then how many more', () => {
    const p = (name: string) => ({ name, cost: 1, path: `S:\\${name}` });
    expect(projectsText(week())).toBe('–');
    expect(projectsText(week({ projectCount: 2, projects: [p('a'), p('b')] }))).toBe('a, b');
    expect(projectsText(week({ projectCount: 7, projects: [p('a'), p('b'), p('c'), p('d'), p('e')] }))).toBe('a, b +5');
  });
});

describe('estimate without the limit', () => {
  const fitWeek = (extra: Partial<FitWeek> = {}): FitWeek => ({ cost: 0, demand: 212, estimated: true, floor: 99, hiddenHours: 86.4, hours: 168, plans: ['pro'], shifts: {}, start: '2026-10-01T05:00:00.000Z', ...extra });
  const input = (weeks: FitWeek[]): PlanFitInput => ({ plan: 'pro', sessions: [], thisWeekSessions: [], weeks });
  /** A week the limit stopped. */
  const stopped = (extra: Partial<WeekRow> = {}) => week({ hitAt: '2026-10-04T08:00:00.000Z', ...extra });

  it('joins the estimate of a finished week above its reading', () => {
    expect(uncappedOf(input([fitWeek()]), stopped({ percent: 99 }))?.demand).toBe(212);
    expect(uncappedText(212.4)).toBe('≈ 212%');
  });

  it('has none when the estimate equals the reading, or the week is in progress or has no percent', () => {
    expect(uncappedOf(input([fitWeek({ demand: 99.2 })]), stopped({ percent: 99 }))).toBeUndefined();
    expect(uncappedOf(input([fitWeek()]), stopped({ inProgress: true, percent: 99 }))).toBeUndefined();
    expect(uncappedOf(input([fitWeek()]), stopped())).toBeUndefined();
    expect(uncappedOf(input([]), stopped({ percent: 99 }))).toBeUndefined();
  });

  it('has none for a week the limit did not stop, even past the hit threshold', () => {
    expect(uncappedOf(input([fitWeek()]), week({ hit: true, percent: 99 }))).toBeUndefined();
  });

  it('gives the median of the estimates only when it exceeds the median peak', () => {
    const weeks = [fitWeek({ demand: 190, floor: 90, start: 'a' }), fitWeek({ demand: 196, floor: 99, start: 'b' }), fitWeek({ demand: 40, floor: 40, start: 'c' })];
    expect(uncappedMedian(input(weeks), 90)).toBe(190);
    expect(uncappedMedian(input(weeks), 190)).toBeUndefined();
    expect(uncappedMedian(input(weeks), undefined)).toBeUndefined();
  });

  it('stays on the % read in a usage offer, which alone adds no estimate', () => {
    const planFit = input([fitWeek({ demand: 99, floor: 99, rate: 2 })]);
    expect(uncappedOf(planFit, stopped({ percent: 99 }))).toBeUndefined();
    expect(uncappedMedian(planFit, 99)).toBeUndefined();
    expect(uncappedOf(input([fitWeek({ rate: 2 })]), stopped({ percent: 99 }))).toMatchObject({ demand: 212, floor: 99 });
  });

  it('shows the estimate of a week from another plan on that plan, like its peak', () => {
    // On Max, a Pro week at its limit reads 20% and is estimated at 42% without it: 210% of Pro.
    const planFit = { ...input([fitWeek({ demand: 42, floor: 20 })]), plan: 'max5' as const };
    const pro = stopped({ percent: 20, plan: 'pro', planPercent: 100 });
    expect(uncappedOf(planFit, pro)).toMatchObject({ demand: 210, floor: 100 });
    // A week on the current plan keeps the Plans tab's numbers.
    const max5 = stopped({ percent: 20, plan: 'max5', planPercent: 20 });
    expect(uncappedOf(planFit, max5)).toMatchObject({ demand: 42, floor: 20 });
  });

  it('keeps the estimate of each week and its median, whatever the Plans tab shows on the plan a week ran on', () => {
    const weeks = [fitWeek({ start: '2026-09-17T05:00:00.000Z' }), fitWeek({ demand: 60, floor: 60, start: '2026-09-24T05:00:00.000Z' }), fitWeek({ demand: 150, floor: 100, start: '2026-10-01T05:00:00.000Z' })];
    const planFit = input(weeks);
    expect(uncappedOf(planFit, stopped({ percent: 99, start: weeks[0]!.start }))?.demand).toBe(212);
    expect(uncappedOf(planFit, stopped({ percent: 100, start: weeks[2]!.start }))?.demand).toBe(150);
    expect(uncappedMedian(planFit, 60)).toBe(150);
    // The Plans tab's chart reads these weeks, on Pro, as their reading.
    expect(chartBars(planFit, 'pro', 0, 'UTC').map(bar => bar.label)).toEqual(['99%', '60%', '100%']);
  });
});

describe('restartTip', () => {
  const part = (extra: Partial<WeekPart>): WeekPart => ({ end: '2026-10-03T10:00:00.000Z', percent: 0, plan: 'pro', planPercent: 0, start: '2026-10-01T05:00:00.000Z', ...extra });

  it('lists the parts of a plan change, one line each', () => {
    const parts = [part({ planPercent: 100 }), part({ end: '2026-10-08T05:00:00.000Z', percent: 6, plan: 'max5', planPercent: 30, start: '2026-10-03T10:00:00.000Z' })];
    expect(restartTip(week({ parts, planChange: true }), 'UTC')).toBe('Pro until Sat 3 Oct 10:00: 100%\nMax from Sat 3 Oct 10:00: 30%');
  });

  it('marks an estimated part', () => {
    const parts = [part({ percentEstimated: true, planPercent: 40 }), part({ planPercent: 5, start: '2026-10-03T10:00:00.000Z' })];
    expect(restartTip(week({ parts }), 'UTC')).toBe('Pro until Sat 3 Oct 10:00: ~40%\nPro from Sat 3 Oct 10:00: 5%');
  });

  it('explains a plan change without a reset', () => {
    expect(restartTip(week({ planChange: true }), 'UTC')).toContain('The usage did not restart');
  });
});

describe('chart and list figures', () => {
  it('names the span from the oldest week\'s reset to the newest week\'s end, without weekdays', () => {
    const weeks = [week({ end: '2026-10-08T05:00:00.000Z', start: '2026-10-01T05:00:00.000Z' }), week({ end: '2026-10-01T05:00:00.000Z', start: '2026-09-24T05:00:00.000Z' })];
    expect(weeksSpan(weeks, 'UTC')).toBe('24 Sept – 8 Oct');
    expect(weeksSpan([], 'UTC')).toBe('');
    expect(barDate('2026-10-01T05:00:00.000Z', 'UTC')).toBe('1 Oct');
  });

  it('shows every label while the bars are wide enough, else every n-th', () => {
    expect(labelStep(undefined, 50)).toBe(1);
    expect(labelStep(60, 50)).toBe(1);
    expect(labelStep(25, 50)).toBe(2);
    expect(labelStep(10, 50)).toBe(5);
  });

  it('splits a column between a restarted week\'s parts: the bars share one bar\'s width, the hover areas the whole column', () => {
    const [first, second] = partLayout(2);
    expect(first!.left).toBe(0);
    expect(first!.width).toBe(50);
    expect(first!.barLeft).toBeCloseTo(28);
    expect(first!.barRight).toBeCloseTo(0);
    expect(second!.left).toBe(50);
    expect(second!.barLeft).toBeCloseTo(0);
    expect(second!.barRight).toBeCloseTo(28);
  });

  it('tiles the column with the hover areas of three parts, their bars side by side between the insets', () => {
    const layout = partLayout(3);
    expect(layout[0]!.left).toBe(0);
    layout.slice(1).forEach((area, i) => expect(area.left).toBeCloseTo(layout[i]!.left + layout[i]!.width));
    expect(layout[2]!.left + layout[2]!.width).toBeCloseTo(100);
    // The middle bar fills its area: the outer areas hold the insets.
    expect(layout[1]!.barLeft).toBeCloseTo(0);
    expect(layout[1]!.barRight).toBeCloseTo(0);
    expect(layout[1]!.width).toBeCloseTo(24);
  });

  it('names every restart under its column, unless a newer one is too close for both lines', () => {
    const texts = ['Pro → Max', undefined, 'free reset', undefined, undefined, undefined, 'free reset'];
    expect(restartLines(texts, undefined)).toEqual([true, false, true, false, false, false, true]);
    // 70 px columns: two columns apart is room enough.
    expect(restartLines(texts, 70)).toEqual([true, false, true, false, false, false, true]);
    // 30 px columns, as on a phone: the 2 columns between the first two are too few; the newest keeps its line.
    expect(restartLines(texts, 30)).toEqual([false, false, true, false, false, false, true]);
  });

  describe('part labels', () => {
    const hitThenMax = [{ percent: 100, text: '100%' }, { percent: 57, text: '57%' }];

    it('labels every part while the plot is not measured', () => {
      expect(partLabels(hitThenMax, undefined, undefined)).toEqual([true, true]);
    });

    it('labels both parts of a desktop column when the labels clear each other and the bars', () => {
      expect(partLabels(hitThenMax, 63, 230)).toEqual([true, true]);
      // "~32%" runs under 2 px over the red bar's edge: kept.
      expect(partLabels([{ hit: true, percent: 100, text: '100%' }, { percent: 32, text: '~32%' }], 69, 230)).toEqual([true, true]);
    });

    it('drops a label that would sit on the taller part beside it, in a phone\'s narrow column', () => {
      expect(partLabels(hitThenMax, 30, 180)).toEqual([true, false]);
    });

    it('keeps the label of the part that hit the limit when two at the same height would overlap, else the last one\'s', () => {
      expect(partLabels([{ hit: true, percent: 100, text: '100%' }, { percent: 98, text: '98%' }], 63, 230)).toEqual([true, false]);
      expect(partLabels([{ percent: 97, text: '97%' }, { percent: 98, text: '98%' }], 63, 230)).toEqual([false, true]);
    });
  });

  describe('a restarted week\'s part', () => {
    const part = (extra: Partial<WeekPart>): WeekPart => ({ end: '2026-10-03T10:00:00.000Z', percent: 20, plan: 'pro', planPercent: 100, start: '2026-10-01T05:00:00.000Z', ...extra });
    const upgraded = week({ parts: [part({ hitAt: '2026-10-02T10:00:00.000Z' }), part({ end: '2026-10-08T05:00:00.000Z', percent: 30, plan: 'max5', planPercent: 30, start: '2026-10-03T10:00:00.000Z' })], planChange: true, start: '2026-10-01T05:00:00.000Z' });

    it('titles its tooltip with its span, and says nothing else while its label shows its %', () => {
      expect(partTip(upgraded, 0, 'UTC')).toEqual({ lines: [], title: 'Thu 1 Oct 05:00 → Sat 3 Oct 10:00' });
      expect(partTip(upgraded, 1, 'UTC')).toEqual({ lines: [], title: 'Sat 3 Oct 10:00 → Thu 8 Oct 05:00' });
    });

    it('gives its % and plan when its label is not drawn', () => {
      expect(partTip(upgraded, 1, 'UTC', true).lines).toEqual(['30% of Max']);
    });

    it('names what restarted the week: a plan change by its plans, a reset on the same plan as free', () => {
      expect(restartText(upgraded)).toBe('Pro → Max');
      expect(restartText(week({ parts: [part({ plan: 'max5' }), part({ plan: 'max5' })] }))).toBe('free reset');
      expect(restartText(week({ parts: [part({}), part({ plan: 'max5' }), part({ plan: 'max5' })] }))).toBe('Pro → Max, free reset');
    });

    it('gives its own estimate without the limit on its own plan, only when above its %', () => {
      const fit = { cost: 0, demand: 70, estimated: true, floor: 50, hiddenHours: 40, hours: 168, parts: [{ demand: 26 }, { demand: 30 }], plans: ['pro' as const, 'max5' as const], shifts: {}, start: upgraded.start };
      const input: PlanFitInput = { plan: 'max5', sessions: [], thisWeekSessions: [], weeks: [fit] };
      // 26% of Max is 130% of Pro; the Max part's estimate is its reading.
      expect(partUncapped(input, upgraded, 0)).toBeCloseTo(130);
      expect(partUncapped(input, upgraded, 1)).toBeUndefined();
      // A part the limit did not stop has none, even above its %.
      const fresh = { ...fit, parts: [{ demand: 26 }, { demand: 40 }] };
      expect(partUncapped({ ...input, weeks: [fresh] }, upgraded, 1)).toBeUndefined();
    });

    it('reads the estimate of a part of the week in progress from the parts before the running one', () => {
      const running = { ...upgraded, inProgress: true as const };
      expect(partUncapped({ plan: 'max5', sessions: [], thisWeekParts: [{ demand: 26 }], thisWeekSessions: [], weeks: [] }, running, 0)).toBeCloseTo(130);
      expect(partUncapped({ plan: 'max5', sessions: [], thisWeekParts: [{ demand: 26 }], thisWeekSessions: [], weeks: [] }, running, 1)).toBeUndefined();
      expect(partUncapped({ plan: 'max5', sessions: [], thisWeekSessions: [], weeks: [] }, running, 0)).toBeUndefined();
    });

    it('writes the list\'s estimate per part like the peak, a dash for a part without one', () => {
      expect(listUncappedText([136.2, undefined])).toBe('136% → –');
      expect(listUncappedText([undefined, 103])).toBe('– → 103%');
      expect(listUncappedText([undefined, undefined])).toBe('');
      // A week that never restarted: its one estimate, with no "≈" beside the peak.
      expect(listUncappedText([212.4])).toBe('212%');
      expect(listUncappedText([undefined])).toBe('');
    });
  });

  it('flags the sessions that hit the limit and the ones it blocked, weekly hits left out', () => {
    expect(sessionsFlag(week())).toBe('');
    expect(sessionsFlag(week({ blockedSessions: 1, cappedSessions: 2 }))).toBe('2 hit the limit, 1 of them blocked');
    expect(sessionsFlag(week({ limitHits: ['2026-10-02T00:00:00.000Z'] }))).toBe('');
  });
});

describe('unused share', () => {
  const stats = (unusedValue: { amount: number; estimated?: true; price: number }) => ({ blocked: 0, hit: 0, unusedValue: { ...unusedValue, weeks: 2 } });

  it('gives the total\'s share of the plan price, "~" when estimated', () => {
    expect(unusedShareText(stats({ amount: 7, price: 116 }))).toBe('6% of $116');
    expect(unusedShareText(stats({ amount: 7, estimated: true, price: 116 }))).toBe('~6% of $116');
  });

  it('says "<1%" for a share above 0 that rounds to 0%, and "0%" only for none', () => {
    expect(unusedShareText(stats({ amount: 0.2, price: 116 }))).toBe('<1% of $116');
    expect(unusedShareText(stats({ amount: 0, price: 116 }))).toBe('0% of $116');
  });

  it('is absent without a total', () => {
    expect(unusedShareText({ blocked: 0, hit: 0 })).toBeUndefined();
  });
});
