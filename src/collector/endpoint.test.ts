// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Credentials } from './endpoint.ts';

import { fetchUsage, parseUsageResponse, readCredentials, roundToMinute } from './endpoint.ts';

// Trimmed from a real response (2026-10-02).
const RESPONSE = {
  extra_usage: { is_enabled: false },
  five_hour: { resets_at: '2026-10-02T12:50:00.452964+00:00', utilization: 35.0 },
  seven_day: { resets_at: '2026-10-07T20:00:00.452990+00:00', utilization: 44.0 },
  seven_day_opus: null,
  seven_day_breakdown: {
    window_started_at: '2026-09-30T20:00:00.452990+00:00',
    rows: [
      { key: 'claude_code', percent: 100 },
      { key: 'chat', percent: 0 },
    ],
  },
};

// A whole answer, every field of a real one (Max 5x) with made-up values; mapped in
// docs/technical/usage-endpoint.md.
function usageWindow(utilization: number, precise: number, resetsAt: string) {
  return {
    limit_dollars: null,
    locked_reason: null,
    remaining_dollars: null,
    resets_at: resetsAt,
    used_dollars: null,
    utilization,
    utilization_precise: precise,
  };
}
const FULL_RESPONSE = {
  amber_cistern: null,
  amber_cistern_offer: null,
  amber_gauge: null,
  amber_ladder: null,
  brass_thimble: null,
  cedar_ember: null,
  cinder_cove: null,
  copper_kite: null,
  five_hour: usageWindow(41, 40.3, '2026-11-04T15:00:00.512301+00:00'),
  granite_teacup: null,
  harbor_lantern: null,
  iguana_necktie: null,
  indicator: null,
  juniper_tide: null,
  maple_sundial: null,
  member_dashboard_available: false,
  message_limit: null,
  nimbus_quill: null,
  omelette_promotional: null,
  pace: null,
  promo_credits: null,
  seven_day: usageWindow(23, 22.6, '2026-11-05T20:00:00.512330+00:00'),
  seven_day_cowork: null,
  seven_day_oauth_apps: null,
  seven_day_omelette: null,
  seven_day_opus: null,
  seven_day_sonnet: null,
  starry_waterfall: null,
  tangelo: null,
  usage_credits_settings_path: null,
  usage_scopes: null,
  wattle_ember: null,
  weekly_scoped_shares: [{ allowance_percent_of_weekly: 50, limit_index: 2, used_percent_of_weekly: 6 }],
  extra_usage: {
    credits_can_pay: 'no',
    credits_ever_enabled: false,
    currency: null,
    daily: null,
    decimal_places: null,
    disabled_reason: null,
    is_enabled: false,
    monthly_limit: null,
    spend_limit_reached: false,
    used_credits: null,
    user_disabled: false,
    utilization: null,
    weekly: null,
  },
  limits: [
    { group: 'session', is_active: true, kind: 'session', percent: 41, percent_precise: 40.3, resets_at: '2026-11-04T15:00:00.512301+00:00', scope: null, severity: 'normal' },
    { group: 'weekly', is_active: false, kind: 'weekly_all', percent: 23, percent_precise: 22.6, resets_at: '2026-11-05T20:00:00.512330+00:00', scope: null, severity: 'normal' },
    { group: 'weekly', is_active: false, kind: 'weekly_scoped', percent: 12, percent_precise: 11.4, resets_at: '2026-11-05T19:59:59.512517+00:00', scope: { model: { id: null, display_name: 'Fable' }, surface: null }, severity: 'normal' },
  ],
  seven_day_breakdown: {
    as_of: '2026-11-04T11:41:07.204118+00:00',
    window_started_at: '2026-10-29T20:00:00.512330+00:00',
    rows: [
      { display_name: 'Claude Code', key: 'claude_code', percent: 80, percent_of_limit: 19 },
      { display_name: 'Chats', key: 'chat', percent: 20, percent_of_limit: 5 },
      { display_name: 'Cowork', key: 'cowork', percent: 0, percent_of_limit: 0 },
      { display_name: 'Other', key: 'other', percent: 0, percent_of_limit: 0 },
    ],
  },
  spend: {
    auto_reload: null,
    balance: null,
    can_purchase_credits: false,
    can_toggle: false,
    cap: null,
    disabled_reason: null,
    disclaimer: 'Usage credits cover you when you hit your plan limits. [Learn more](https://support.claude.com/articles/12429409)',
    enabled: false,
    limit: null,
    percent: 0,
    severity: 'normal',
    spent: null,
    used: { amount_minor: 0, currency: 'USD', exponent: 2 },
  },
};

describe('roundToMinute', () => {
  it('removes the sub-minute jitter', () => {
    expect(roundToMinute('2026-10-07T20:00:00.452990+00:00')).toBe('2026-10-07T20:00:00.000Z');
    expect(roundToMinute('nonsense')).toBeUndefined();
  });
});

describe('parseUsageResponse', () => {
  it('extracts the weekly and 5-hour windows and the Claude Code share', () => {
    expect(parseUsageResponse(RESPONSE, '2026-10-02T08:57:07.000Z')).toEqual({
      claudeCodeShare: 100,
      fiveHour: 35,
      fiveHourResetsAt: '2026-10-02T12:50:00.000Z',
      source: 'endpoint',
      ts: '2026-10-02T08:57:07.000Z',
      weekly: 44,
      weeklyResetsAt: '2026-10-07T20:00:00.000Z',
    });
  });

  it('reads a whole answer of the current shape', () => {
    expect(parseUsageResponse(FULL_RESPONSE, '2026-11-04T11:45:00.000Z')).toEqual({
      claudeCodeShare: 80,
      fiveHour: 40.3,
      fiveHourResetsAt: '2026-11-04T15:00:00.000Z',
      modelCaps: [{ allowance: 50, model: 'Fable', percent: 11.4 }],
      source: 'endpoint',
      ts: '2026-11-04T11:45:00.000Z',
      weekly: 22.6,
      weeklyResetsAt: '2026-11-05T20:00:00.000Z',
    });
  });

  it('falls back to the whole percentage per window when the precise one is missing or not a number', () => {
    const window = (fields: object) => ({ resets_at: '2026-11-05T20:00:00.000Z', ...fields });
    const parsed = parseUsageResponse({
      five_hour: window({ utilization: 41, utilization_precise: null }),
      seven_day: window({ utilization: 23, utilization_precise: '22.6' }),
    }, 'x');
    expect(parsed?.weekly).toBe(23);
    expect(parsed?.fiveHour).toBe(41);

    const mixed = parseUsageResponse({
      five_hour: window({ utilization: 41 }),
      seven_day: window({ utilization: 23, utilization_precise: 22.6 }),
    }, 'x');
    expect(mixed?.weekly).toBe(22.6);
    expect(mixed?.fiveHour).toBe(41);
  });

  it('uses the precise percentage of a window without a whole one', () => {
    const parsed = parseUsageResponse({
      five_hour: { resets_at: '2026-11-04T15:00:00.000Z', utilization_precise: 40.3 },
      seven_day: { resets_at: '2026-11-05T20:00:00.000Z', utilization_precise: 22.6 },
    }, 'x');
    expect(parsed?.weekly).toBe(22.6);
    expect(parsed?.fiveHour).toBe(40.3);
  });

  describe('model caps', () => {
    const week = { resets_at: '2026-11-05T20:00:00.000Z', utilization: 23 };
    const scoped = (name: unknown, fields: object = {}) => ({
      kind: 'weekly_scoped',
      percent: 12,
      percent_precise: 11.4,
      scope: { model: { display_name: name } },
      ...fields,
    });
    const parse = (limits: unknown, shares?: unknown) =>
      parseUsageResponse({ limits, seven_day: week, weekly_scoped_shares: shares }, 'x');

    it('reads one cap per scoped entry, matching its size by the entry\'s index in limits', () => {
      const parsed = parse(
        [{ kind: 'session', percent: 1 }, scoped('Fable'), { kind: 'weekly_all', percent: 5 }, scoped('Other', { percent: 7, percent_precise: undefined })],
        [{ allowance_percent_of_weekly: 20, limit_index: 3 }, { allowance_percent_of_weekly: 50, limit_index: 1 }],
      );
      expect(parsed?.modelCaps).toEqual([
        { allowance: 50, model: 'Fable', percent: 11.4 },
        { allowance: 20, model: 'Other', percent: 7 },
      ]);
    });

    it('skips an entry without a model name or a numeric percent', () => {
      const parsed = parse([
        scoped(undefined),
        scoped(''),
        scoped('NoPercent', { percent: 'x', percent_precise: null }),
        null,
        scoped('Fable'),
      ]);
      expect(parsed?.modelCaps).toEqual([{ model: 'Fable', percent: 11.4 }]);
    });

    it('stores no list without a scoped entry, and leaves the size out without a matching share', () => {
      expect(parse([{ kind: 'weekly_all', percent: 5 }])).not.toHaveProperty('modelCaps');
      expect(parse([])).not.toHaveProperty('modelCaps');
      expect(parse('nonsense', 5)).toMatchObject({ weekly: 23 });
      expect(parse('nonsense', 5)).not.toHaveProperty('modelCaps');
      expect(parse([scoped('Fable')], [{ allowance_percent_of_weekly: 50, limit_index: 5 }])?.modelCaps).toEqual([{ model: 'Fable', percent: 11.4 }]);
      expect(parse([scoped('Fable')], 'nonsense')?.modelCaps).toEqual([{ model: 'Fable', percent: 11.4 }]);
    });
  });

  it('rejects a response without the weekly window', () => {
    expect(parseUsageResponse({ five_hour: RESPONSE.five_hour }, 'x')).toBeUndefined();
    expect(parseUsageResponse(null, 'x')).toBeUndefined();
  });
});

describe('readCredentials', () => {
  let dir: string;
  const now = Date.parse('2026-10-02T09:00:00Z');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cca-creds-'));
  });
  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const write = (content: unknown) => writeFile(join(dir, '.credentials.json'), JSON.stringify(content));

  it('reads the token and the subscription', async () => {
    await write({ claudeAiOauth: { accessToken: 'tok', expiresAt: now + 3_600_000, rateLimitTier: 'tier', subscriptionType: 'pro' } });
    expect(await readCredentials(dir, now)).toEqual({ expiresAt: now + 3_600_000, rateLimitTier: 'tier', subscriptionType: 'pro', token: 'tok' });
  });

  it('reports a missing file or token', async () => {
    expect(await readCredentials(dir, now)).toBe('no-token');
    await write({ claudeAiOauth: {} });
    expect(await readCredentials(dir, now)).toBe('no-token');
  });

  it('reports an expired token instead of refreshing it', async () => {
    await write({ claudeAiOauth: { accessToken: 'tok', expiresAt: now - 1 } });
    expect(await readCredentials(dir, now)).toBe('expired');
  });
});

describe('fetchUsage', () => {
  const credentials: Credentials = { subscriptionType: 'pro', token: 'secret-token' };
  const now = Date.parse('2026-10-02T08:57:07Z');

  it('sends the token and a Claude Code user agent, and adds the subscription', async () => {
    const fetchImpl = vi.fn(async () => Response.json(RESPONSE));
    const snapshot = await fetchUsage(credentials, '2.1.287', now, fetchImpl);
    expect(snapshot).toMatchObject({ subscriptionType: 'pro', weekly: 44 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/api/oauth/usage');
    expect(init.headers).toMatchObject({ 'Authorization': 'Bearer secret-token', 'User-Agent': 'claude-code/2.1.287' });
  });

  it('maps failures to error kinds', async () => {
    expect(await fetchUsage(credentials, '1', now, async () => new Response('', { status: 429 }))).toBe('http-429');
    expect(await fetchUsage(credentials, '1', now, async () => new Response('not json'))).toBe('bad-shape');
    expect(await fetchUsage(credentials, '1', now, async () => Response.json({}))).toBe('bad-shape');
    expect(await fetchUsage(credentials, '1', now, async () => {
      throw new TypeError('offline');
    })).toBe('network');
  });
});
