import { describe, expect, it } from 'vitest';

import type { PlanFitInput } from '@/core/planFit';
import type { FiveHourWindow } from '@/core/sessions';
import type { PlanPeriod } from '@/core/types';
import type { WeekRow } from '@/core/weekHistory';

import { HOUR_MS, WEEK_MS } from '@/core/calibration';
import { buildPlanFitInput } from '@/core/planFit';
import { formatSessionDay, formatSpan, nowMark, peakText, projectsText, timelineRows, uncappedSessionOf, uncappedSessionTip, windowsOnDays } from '@/dashboard/sessionsData';

function win(start: string, end: string, extra: Partial<FiveHourWindow> = {}): FiveHourWindow {
  return { cost: 0, end, messages: 0, projects: [], source: 'reading', start, ...extra };
}

describe('timelineRows', () => {
  it('places a window by its local time and splits it at midnight', () => {
    // Paris is UTC+2: 21:00–02:00 local.
    const window = win('2026-10-01T19:00:00.000Z', '2026-10-02T00:00:00.000Z');
    const rows = timelineRows([window], ['2026-10-02', '2026-10-01'], 'Europe/Paris');
    expect(rows.map(r => r.day)).toEqual(['2026-10-02', '2026-10-01']);
    const [after] = rows[0]!.parts;
    const [before] = rows[1]!.parts;
    expect(before).toMatchObject({ continuesLeft: false, continuesRight: true, hasLabel: true, left: 87.5 });
    expect(before!.width).toBeCloseTo(12.5);
    expect(after).toMatchObject({ continuesLeft: true, continuesRight: false, hasLabel: false, left: 0 });
    expect(after!.width).toBeCloseTo(100 / 12);
  });

  it('labels the wider piece of a window split near midnight', () => {
    // Paris is UTC+2: 23:20–04:20 local, only 40 minutes before midnight.
    const window = win('2026-10-01T21:20:00.000Z', '2026-10-02T02:20:00.000Z');
    const [after, before] = timelineRows([window], ['2026-10-02', '2026-10-01'], 'Europe/Paris');
    expect(before!.parts[0]!.hasLabel).toBe(false);
    expect(after!.parts[0]!.hasLabel).toBe(true);
  });

  it('keeps the label on the start piece when the next day has no row', () => {
    const window = win('2026-10-01T21:20:00.000Z', '2026-10-02T02:20:00.000Z');
    const [row] = timelineRows([window], ['2026-10-01'], 'Europe/Paris');
    expect(row!.parts[0]!.hasLabel).toBe(true);
  });

  it('spreads one peak fill across a split window, filling pieces in order', () => {
    // Paris is UTC+2: 19:25–00:25 local, a 5-hour window at 65%. The 3h15 fill
    // lands inside the before-midnight piece, so the 25-minute one stays empty.
    const window = win('2026-10-01T17:25:00.000Z', '2026-10-01T22:25:00.000Z', { peak: 65 });
    const rows = timelineRows([window], ['2026-10-02', '2026-10-01'], 'Europe/Paris');
    const [after] = rows[0]!.parts;
    const [before] = rows[1]!.parts;
    // Before-midnight piece is 275 of the 300 minutes; 195 min (65%) fill it 70.9%.
    expect(before!.fillWidth).toBeCloseTo(195 / 275 * 100);
    expect(after!.fillWidth).toBe(0);
  });

  it('carries no fill without a peak, and a same-day window is not cut', () => {
    const rows = timelineRows([win('2026-10-01T08:00:00.000Z', '2026-10-01T13:00:00.000Z')], ['2026-10-01'], 'UTC');
    expect(rows[0]!.parts[0]).toMatchObject({ continuesLeft: false, continuesRight: false, fillWidth: undefined });
  });

  it('leaves out windows outside the day', () => {
    const rows = timelineRows([win('2026-10-01T08:00:00.000Z', '2026-10-01T13:00:00.000Z')], ['2026-10-02'], 'UTC');
    expect(rows[0]!.parts).toEqual([]);
  });
});

describe('nowMark', () => {
  it('places now on its local day, as a % of that day', () => {
    // 22:00 in Paris (UTC+2).
    const mark = nowMark(Date.parse('2026-10-03T20:00:00Z'), 'Europe/Paris');
    expect(mark.day).toBe('2026-10-03');
    expect(mark.left).toBeCloseTo(22 / 24 * 100);
  });

  it('measures a 25-hour day when the clocks go back', () => {
    // Sun 25 Oct 2026 in Paris runs 25 hours; 13:00 local is 14 hours in.
    expect(nowMark(Date.parse('2026-10-25T12:00:00Z'), 'Europe/Paris').left).toBeCloseTo(14 / 25 * 100);
  });
});

describe('labels', () => {
  it('formats days and spans in the summary time zone', () => {
    expect(formatSessionDay('2026-10-01')).toMatch(/^Thu 1 Oct/);
    expect(formatSpan(win('2026-10-01T08:12:00.000Z', '2026-10-01T13:12:00.000Z'), 'Europe/Paris')).toBe('10:12–15:12');
  });

  it('writes the peak as read, estimated or missing', () => {
    expect(peakText(win('', '', { peak: 47 }))).toBe('47%');
    expect(peakText(win('', '', { peak: 47.4, peakEstimated: true }))).toBe('~47%');
    expect(peakText(win('', ''))).toBe('–');
  });

  it('names up to two projects', () => {
    const project = (name: string) => ({ name, cost: 1, path: name });
    expect(projectsText(win('', '', { projects: ['a', 'b'].map(project) }))).toBe('a, b');
    expect(projectsText(win('', '', { projects: ['a', 'b', 'c', 'd'].map(project) }))).toBe('a, b +2');
    expect(projectsText(win('', ''))).toBe('–');
  });
});

describe('uncappedSessionOf', () => {
  const START = Date.parse('2026-07-10T07:00:00Z');
  const iso = (ms: number) => new Date(ms).toISOString();
  const week: WeekRow = {
    blockedSessions: 0,
    cappedSessions: 0,
    cost: 100,
    days: [],
    end: iso(START + WEEK_MS),
    messages: 10,
    percent: 50,
    projectCount: 0,
    projects: [],
    sessions: 0,
    source: 'reading',
    start: iso(START),
  };
  const planHistory: PlanPeriod[] = [{ from: iso(START - WEEK_MS), plan: 'pro', source: 'manual' }, { from: iso(START + 3 * 24 * HOUR_MS), plan: 'max5', source: 'manual' }];
  const at = (day: number) => START + day * 24 * HOUR_MS;
  const window = (startMs: number, extra: Partial<FiveHourWindow> = {}): FiveHourWindow => ({
    cost: 10,
    end: iso(startMs + 5 * HOUR_MS),
    messages: 5,
    peak: 20,
    projects: [],
    source: 'reading',
    start: iso(startMs),
    ...extra,
  });
  // A Pro window that hit its limit 2 h in (100% of Pro is 20% of Max), then two calm windows on Max: 5 %/h of Max.
  const capped = window(at(1), { capped: true, cappedAt: iso(at(1) + 2 * HOUR_MS), capPercent: 100, peak: 100 });
  const calm = [window(at(4)), window(at(5))];
  const windows = [capped, ...calm];
  const planFitOf = (plan: 'max5' | 'pro', sessionWindows = windows): PlanFitInput => buildPlanFitInput({
    plan,
    planHistory: plan === 'pro' ? [{ from: iso(START - WEEK_MS), plan: 'pro', source: 'manual' }] : planHistory,
    sessionWindows,
    weekHistory: { stats: { blocked: 0, hit: 0 }, weeks: [week] },
    costBetween: () => 0,
  });

  it('gives a capped session its estimate on the plan it ran on, from the Plans tab demand', () => {
    const planFit = planFitOf('max5');
    const fit = planFit.sessions.find(s => s.start === capped.start)!;
    // 20% of Max + 3 h at 5 %/h = 35% of Max, 175% of Pro.
    expect(fit.demand).toBeCloseTo(35);
    const shown = uncappedSessionOf(planFit, capped)!;
    expect(shown.demand).toBeCloseTo(fit.demand * 5);
    expect(shown.demand).toBeCloseTo(175);
    expect(shown.floor).toBeCloseTo(100);
    expect(shown.plan).toBe('pro');
  });

  it('reads a session of the current plan as the Plans tab does', () => {
    const own = [window(at(1)), window(at(2)), window(at(4), { cappedAt: iso(at(4) + 2 * HOUR_MS), capPercent: 100, peak: 100 })];
    const planFit = buildPlanFitInput({ plan: 'max5', planHistory: [{ from: iso(START - WEEK_MS), plan: 'max5', source: 'manual' }], sessionWindows: own, weekHistory: { stats: { blocked: 0, hit: 0 }, weeks: [week] }, costBetween: () => 0 });
    const shown = uncappedSessionOf(planFit, own[2]!)!;
    expect(shown.demand).toBe(planFit.sessions[2]!.demand);
    expect(shown.demand).toBeGreaterThan(100);
  });

  it('is empty when the estimate equals the peak at the displayed precision', () => {
    const planFit = planFitOf('max5');
    expect(uncappedSessionOf(planFit, calm[0]!)).toBeUndefined();
    // A cap with nothing hidden.
    const flush = window(at(6), { cappedAt: iso(at(6) + 5 * HOUR_MS), capPercent: 100, peak: 100 });
    expect(uncappedSessionOf(planFitOf('max5', [...calm, flush]), flush)).toBeUndefined();
  });

  it('is empty for a window in progress, without a peak, or outside the compared sessions', () => {
    const planFit = planFitOf('max5');
    expect(uncappedSessionOf(planFit, { ...capped, inProgress: true })).toBeUndefined();
    expect(uncappedSessionOf(planFit, { ...capped, peak: undefined })).toBeUndefined();
    expect(uncappedSessionOf(planFit, window(at(2), { cappedAt: iso(at(2) + HOUR_MS), capPercent: 100, peak: 100 }))).toBeUndefined();
  });

  it('gives a finished window of the week in progress its estimate', () => {
    const later = window(at(8), { cappedAt: iso(at(8) + 2 * HOUR_MS), capPercent: 100, peak: 100 });
    const planFit = buildPlanFitInput({
      plan: 'max5',
      planHistory,
      sessionWindows: [...windows, later],
      weekHistory: { stats: { blocked: 0, hit: 0 }, weeks: [{ ...week, end: iso(START + 2 * WEEK_MS), inProgress: true, start: iso(START + WEEK_MS) }, week] },
      costBetween: () => 0,
    });
    // 100% of Max + 3 h at 5 %/h.
    expect(uncappedSessionOf(planFit, later)!.demand).toBeCloseTo(115);
  });

  it('is empty for a window that ran on a plan without a 5-hour limit', () => {
    const history: PlanPeriod[] = [{ from: iso(START - WEEK_MS), plan: 'max20', source: 'manual' }, { from: iso(at(3)), plan: 'max5', source: 'manual' }];
    const planFit = buildPlanFitInput({ plan: 'max5', planHistory: history, sessionWindows: windows, weekHistory: { stats: { blocked: 0, hit: 0 }, weeks: [week] }, costBetween: () => 0 });
    expect(uncappedSessionOf(planFit, capped)).toBeUndefined();
  });

  describe('uncappedSessionTip', () => {
    it('says the minimum, the hidden time and since when, naming a plan that is not the current one', () => {
      const planFit = planFitOf('max5');
      expect(uncappedSessionTip(capped, uncappedSessionOf(planFit, capped)!, planFit.plan, 'UTC')).toBe('At least 100% of Pro: 3 h 0 min after the limit at 09:00 were filled at your typical pace.');
    });

    it('names the own pace of the session when it filled the time', () => {
      const planFit = planFitOf('pro');
      const fit = { ...planFit.sessions.find(s => s.start === capped.start)!, pace: 'own' as const };
      expect(uncappedSessionTip(capped, fit, 'pro', 'UTC')).toBe('At least 100%: 3 h 0 min after the limit at 09:00 were filled at this session\'s pace, slowed as your busiest sessions slow.');
    });

    it('leaves the plan out when it is the current one, and the time without a cap time', () => {
      const planFit = planFitOf('pro');
      const fit = planFit.sessions.find(s => s.start === capped.start)!;
      expect(uncappedSessionTip(capped, fit, 'pro', 'UTC')).toBe('At least 100%: 3 h 0 min after the limit at 09:00 were filled at your typical pace.');
      expect(uncappedSessionTip({ ...capped, cappedAt: undefined }, fit, 'pro', 'UTC')).toBe('At least 100%: 3 h 0 min after the limit were filled at your typical pace.');
    });
  });
});

describe('windowsOnDays', () => {
  const windows = [
    win('2026-10-03T08:00:00.000Z', '2026-10-03T13:00:00.000Z'),
    win('2026-10-02T22:00:00.000Z', '2026-10-03T03:00:00.000Z'),
    win('2026-10-02T08:00:00.000Z', '2026-10-02T13:00:00.000Z'),
    win('2026-10-01T08:00:00.000Z', '2026-10-01T13:00:00.000Z'),
  ];
  const starts = (days: string[], timeZone = 'UTC') => windowsOnDays(windows, days, timeZone).map(w => w.start.slice(5, 13));

  it('keeps the windows that touch the days, in the order given', () => {
    expect(starts(['2026-10-02', '2026-10-01'])).toEqual(['10-02T22', '10-02T08', '10-01T08']);
  });

  it('keeps a window that runs over midnight for the day it ends on', () => {
    expect(starts(['2026-10-03'])).toEqual(['10-03T08', '10-02T22']);
  });

  it('reads the days in the time zone given', () => {
    // 22:00 UTC on the 2nd is 00:00 on the 3rd in Paris (UTC+2): the window opens on the 3rd there.
    expect(starts(['2026-10-02'], 'Europe/Paris')).toEqual(['10-02T08']);
    expect(starts(['2026-10-03'], 'Europe/Paris')).toEqual(['10-03T08', '10-02T22']);
    expect(starts(['2026-10-01'], 'Europe/Paris')).toEqual(['10-01T08']);
  });

  it('is empty without days', () => {
    expect(windowsOnDays(windows, [], 'UTC')).toEqual([]);
  });
});
