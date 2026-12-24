import type { Achievements } from '@/core/achievements';
import type { ConversationPage } from '@/core/conversation';
import type { Range } from '@/core/range';
import type { RangedSummary } from '@/core/ranged';
import type { SearchAnswer } from '@/core/search';
import type { DashboardSummary } from '@/core/summary';
import type { PlanPeriod, Status, VersionAnswer } from '@/core/types';
import type { UsageView } from '@/core/usageQueries';
import type { UsageFilter } from '@/core/usageQuery';

export type Summary = DashboardSummary & { status: Status };

export interface ManualReading {
  /** Claude Code's share of the weekly %, 0–100. */
  claudeCodeShare?: number;
  fiveHour?: number;
  weekly: number;
  weeklyResetsAt: string;
}

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A request the server refused, with its status. */
class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T = Summary>(path: string, body?: unknown, params: readonly (readonly [string, string])[] = [], signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams([['tz', timeZone], ...params.map(([name, value]) => [name, value])]);
  const response = await fetch(`/api${path}?${query}`, body === undefined
    ? { signal }
    : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, method: 'POST', signal });
  const json = await response.json() as T | { error?: string };
  if (!response.ok)
    throw new ApiError(response.status, (json && typeof json === 'object' && 'error' in json && json.error) || response.statusText);
  return json as T;
}

export const loadSummary = () => request('/summary');

/** The summary of the data already stored, without importing transcripts first: fast, possibly a little behind. */
export const loadStoredSummary = () => request('/summary', undefined, [['collect', '0']]);

/** What a range is asked besides its bounds. */
export interface RangeAsk {
  filter?: UsageFilter;
  /** The project key of a project page, which `view: 'project'` takes. */
  page?: string;
  /** The period the range's changes compare with. */
  previous?: Range;
  /** Whose usage queries to answer. */
  view?: UsageView;
}

/** The history views over `range`, from the data already stored; `signal` abandons the request. */
export function loadRange(range: Range, signal?: AbortSignal, { filter, page, previous, view }: RangeAsk = {}) {
  const params: [string, string][] = [['from', String(range.from)], ['to', String(range.to)]];
  if (view)
    params.push(['view', view]);
  if (page !== undefined)
    params.push(['page', page]);
  if (previous)
    params.push(['prevFrom', String(previous.from)], ['prevTo', String(previous.to)]);
  for (const [name, values] of [['project', filter?.projects], ['model', filter?.models], ['branch', filter?.branches]] as const) {
    for (const value of values ?? [])
      params.push([name, value]);
  }
  return request<RangedSummary>('/range', undefined, params, signal);
}

/** One conversation call by call, from the data already stored; undefined when the key is of none. */
export async function loadConversation(key: string, signal?: AbortSignal): Promise<ConversationPage | undefined> {
  try {
    return await request<ConversationPage>('/conversation', undefined, [['key', key]], signal);
  }
  catch (error) {
    // 400: a key the server refuses to look up, such as an over-long one typed into the address.
    if (error instanceof ApiError && (error.status === 400 || error.status === 404))
      return undefined;
    throw error;
  }
}

/** Every stored project and conversation, for Browse's search: what is typed in it is not sent. */
export const loadSearch = (signal?: AbortSignal) => request<SearchAnswer>('/search', undefined, [], signal);

/** The achievements' tracks, from every stored call. */
export const loadAchievements = (signal?: AbortSignal) => request<Achievements>('/achievements', undefined, [], signal);

/** Imports transcripts and calls the endpoint now, ignoring the throttle. */
export const refreshNow = () => request('/collect', {});

export interface SettingsUpdate {
  endpointEnabled?: boolean;
  limitThreshold?: number;
  planHistory?: readonly PlanPeriod[];
  /** Whole minutes from 15 to 1440. */
  throttleMinutes?: number;
  updateCheck?: boolean;
  weekLimitThreshold?: number;
}

export const saveSettings = (settings: SettingsUpdate) => request('/settings', settings);

/** The running version and, when npm has a newer one, which; rejects on a server without the route. */
export const loadVersion = () => request<VersionAnswer>('/version');

/** Asks npm for the latest release now, ignoring the daily check; rejects with why it could not. */
export const checkForUpdate = () => request<VersionAnswer>('/update-check', {});

/**
 * Installs the newer release on a global npm install and restarts the server on it. Resolves once
 * the restart started, after npm's install: a minute or two, with the version it installed.
 * Rejects with why it could not.
 */
export const startUpdate = () => request<{ version: string }>('/update', {});

/** The release the server on this page's address is running: after an update, the new one answers it. */
export const loadHealth = () => request<{ version: string }>('/health');

export const reloadPage = () => location.reload();

export const addReading = (reading: ManualReading) => request('/readings', reading);

/** Removes the manual reading taken at `ts`; the server refuses endpoint readings. */
export const deleteReading = (ts: string) => request('/readings/delete', { ts });
