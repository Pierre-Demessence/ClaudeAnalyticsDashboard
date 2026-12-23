import { describe, expect, it } from 'vitest';

import type { ActivityInput } from './activity.ts';
import type { UsageRecord } from './types.ts';

import { buildActivity } from './activity.ts';
import { createRecordIndex } from './recordIndex.ts';

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 0, project: 'S--Dev-app', sessionId: 's1', ts, ...extra };
}

const base: Omit<ActivityInput, 'records'> = { chartFrom: '2026-08-30', timeZone: 'Europe/Paris' };
const activity = (records: UsageRecord[], extra: Partial<ActivityInput> = {}) => buildActivity({ ...base, records, ...extra });

describe('upgrades', () => {
  it('marks the days on which the highest version seen rose, once per day', () => {
    const { upgrades } = activity([
      rec('2026-08-20T10:00:00Z', { version: '2.1.280' }), // first version: not an upgrade
      rec('2026-08-25T10:00:00Z', { version: '2.1.283' }), // before the chart
      rec('2026-09-28T10:00:00Z', { version: '2.1.284' }),
      rec('2026-09-29T10:00:00Z', { version: '2.1.281' }), // an older surface
      rec('2026-09-30T08:00:00Z', { version: '2.1.285' }),
      rec('2026-09-30T20:00:00Z', { version: '2.1.286' }),
      rec('2026-10-01T10:00:00Z', { version: undefined }),
    ]);
    expect(upgrades).toEqual([
      { day: '2026-09-28', version: '2.1.284' },
      { day: '2026-09-30', version: '2.1.286' },
    ]);
  });

  it('ignores a version that does not compare with the highest', () => {
    const { upgrades } = activity([
      rec('2026-10-01T10:00:00Z', { version: '2.1.0' }),
      rec('2026-10-02T10:00:00Z', { version: '2.1.0-beta' }),
      rec('2026-10-03T10:00:00Z', { version: '2.1.1' }),
    ]);
    expect(upgrades).toEqual([{ day: '2026-10-03', version: '2.1.1' }]);
  });

  it('keeps the upgrades within the chart days', () => {
    const { upgrades } = activity([
      rec('2026-08-20T10:00:00Z', { version: '2.0.1' }),
      rec('2026-09-10T10:00:00Z', { version: '2.0.2' }),
      rec('2026-10-01T10:00:00Z', { version: '2.0.3' }),
    ], { chartFrom: '2026-09-01', chartTo: '2026-09-30' });
    expect(upgrades).toEqual([{ day: '2026-09-10', version: '2.0.2' }]);
  });

  it('gives the days of each time zone from the same index', () => {
    const records = [
      rec('2026-09-10T10:00:00Z', { version: '2.0.1' }),
      rec('2026-09-10T23:00:00Z', { version: '2.0.2' }),
    ];
    const index = createRecordIndex(records);
    expect(activity(records, { index }).upgrades).toEqual([{ day: '2026-09-11', version: '2.0.2' }]);
    expect(activity(records, { index, timeZone: 'UTC' }).upgrades).toEqual([{ day: '2026-09-10', version: '2.0.2' }]);
    expect(activity(records, { chartFrom: '2026-09-11', index }).upgrades).toEqual([{ day: '2026-09-11', version: '2.0.2' }]);
  });
});
