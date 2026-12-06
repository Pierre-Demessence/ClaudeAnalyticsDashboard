import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { EndpointError, ModelCap, Snapshot } from '../core/types.ts';

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
/** Skip tokens this close to expiry; Claude Code refreshes them, never us. */
const EXPIRY_MARGIN_MS = 60_000;
const TIMEOUT_MS = 15_000;

export interface Credentials {
  expiresAt?: number;
  rateLimitTier?: string;
  subscriptionType?: string;
  /** Kept in memory only: never logged, stored or sent anywhere but Anthropic. */
  token: string;
}

interface RawCredentials {
  claudeAiOauth?: {
    accessToken?: unknown;
    expiresAt?: unknown;
    rateLimitTier?: unknown;
    subscriptionType?: unknown;
  };
}

const asString = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** Reads Claude Code's OAuth credentials, or says why they are unusable. */
export async function readCredentials(claudeDir: string, now: number): Promise<Credentials | EndpointError> {
  let raw: RawCredentials;
  try {
    raw = JSON.parse(await readFile(join(claudeDir, '.credentials.json'), 'utf8')) as RawCredentials;
  }
  catch {
    return 'no-token';
  }
  const oauth = raw.claudeAiOauth;
  const token = asString(oauth?.accessToken);
  if (!token)
    return 'no-token';
  const expiresAt = typeof oauth?.expiresAt === 'number' ? oauth.expiresAt : undefined;
  if (expiresAt !== undefined && expiresAt - EXPIRY_MARGIN_MS < now)
    return 'expired';
  return {
    expiresAt,
    rateLimitTier: asString(oauth?.rateLimitTier),
    subscriptionType: asString(oauth?.subscriptionType),
    token,
  };
}

/** Normalises the microsecond jitter in reset times. */
export function roundToMinute(iso: string): string | undefined {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms))
    return undefined;
  return new Date(Math.round(ms / 60_000) * 60_000).toISOString();
}

interface Window {
  resets_at?: unknown;
  utilization?: unknown;
  /** One decimal where `utilization` is rounded up to a whole number. */
  utilization_precise?: unknown;
}

interface RawLimit {
  kind?: unknown;
  percent?: unknown;
  percent_precise?: unknown;
  scope?: { model?: { display_name?: unknown } | null } | null;
}

interface RawUsage {
  five_hour?: Window | null;
  limits?: unknown;
  seven_day?: Window | null;
  seven_day_breakdown?: { rows?: { key?: unknown; percent?: unknown }[] } | null;
  weekly_scoped_shares?: unknown;
}

const isNumber = (value: unknown): value is number => typeof value === 'number';

/**
 * The caps on one model inside the week. Entries are matched by kind and scope, never by
 * position or name; a size is read from the shares entry pointing at the cap's index in `limits`.
 */
function parseModelCaps(usage: RawUsage | null): ModelCap[] {
  if (!Array.isArray(usage?.limits))
    return [];
  const shares = Array.isArray(usage.weekly_scoped_shares)
    ? usage.weekly_scoped_shares as { allowance_percent_of_weekly?: unknown; limit_index?: unknown }[]
    : [];
  const caps: ModelCap[] = [];
  (usage.limits as (RawLimit | null)[]).forEach((limit, index) => {
    if (limit?.kind !== 'weekly_scoped')
      return;
    const model = asString(limit.scope?.model?.display_name);
    const percent = [limit.percent_precise, limit.percent].find(isNumber);
    if (!model || percent === undefined)
      return;
    const allowance = shares.find(share => share?.limit_index === index)?.allowance_percent_of_weekly;
    caps.push(isNumber(allowance) ? { allowance, model, percent } : { model, percent });
  });
  return caps;
}

/** The window's precise percentage, else its whole one; each window falls back on its own. */
function windowPercent(window: Window | null | undefined) {
  return [window?.utilization_precise, window?.utilization].find((value): value is number => typeof value === 'number');
}

/** Turns an endpoint response into a snapshot; undefined if the shape changed. */
export function parseUsageResponse(body: unknown, ts: string): Snapshot | undefined {
  const usage = body as RawUsage | null;
  const weekly = windowPercent(usage?.seven_day);
  const weeklyResetsAt = roundToMinute(asString(usage?.seven_day?.resets_at) ?? '');
  if (weekly === undefined || !weeklyResetsAt)
    return undefined;

  const snapshot: Snapshot = { source: 'endpoint', ts, weekly, weeklyResetsAt };
  const fiveHour = windowPercent(usage?.five_hour);
  if (fiveHour !== undefined) {
    snapshot.fiveHour = fiveHour;
    snapshot.fiveHourResetsAt = roundToMinute(asString(usage?.five_hour?.resets_at) ?? '');
  }
  const share = usage?.seven_day_breakdown?.rows?.find(row => row.key === 'claude_code')?.percent;
  if (typeof share === 'number')
    snapshot.claudeCodeShare = share;
  const modelCaps = parseModelCaps(usage);
  if (modelCaps.length > 0)
    snapshot.modelCaps = modelCaps;
  return snapshot;
}

/**
 * Calls the undocumented usage endpoint. The `claude-code/<version>`
 * User-Agent is required: other agents land in a far stricter rate limit.
 */
export async function fetchUsage(
  credentials: Credentials,
  claudeCodeVersion: string,
  now: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Snapshot | EndpointError> {
  let response: Response;
  try {
    response = await fetchImpl(USAGE_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'anthropic-beta': 'oauth-2025-04-20',
        'Authorization': `Bearer ${credentials.token}`,
        'User-Agent': `claude-code/${claudeCodeVersion}`,
      },
    });
  }
  catch {
    return 'network';
  }
  if (!response.ok)
    return `http-${response.status}`;
  let body: unknown;
  try {
    body = await response.json();
  }
  catch {
    return 'bad-shape';
  }
  const snapshot = parseUsageResponse(body, new Date(now).toISOString());
  if (!snapshot)
    return 'bad-shape';
  if (credentials.subscriptionType)
    snapshot.subscriptionType = credentials.subscriptionType;
  if (credentials.rateLimitTier)
    snapshot.rateLimitTier = credentials.rateLimitTier;
  return snapshot;
}
