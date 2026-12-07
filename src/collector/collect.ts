import type { Status, UsageRecord } from '../core/types.ts';

import { planFromSubscription, withDetectedPlan } from '../core/plans.ts';
import { compareVersions } from '../core/versions.ts';
import { readSubscriptionStart } from './account.ts';
import { fetchUsage, readCredentials } from './endpoint.ts';
import { acquireLock, waitForLock } from './lock.ts';
import { malformedLineCount, scanTranscripts } from './scan.ts';
import { SCAN_FORMAT, Store } from './store.ts';

/** Used only until a transcript reveals the installed version. */
const FALLBACK_CLAUDE_CODE_VERSION = '2.1.287';

export interface CollectOptions {
  claudeDir: string;
  dataDir: string;
  fetchImpl?: typeof fetch;
  /**
   * Look at every transcript (default). Otherwise only the recently changed ones
   * (see `RECENT_MS`); a format re-read looks at all of them anyway.
   */
  fullScan?: boolean;
  /** Call the endpoint even if the throttle has not elapsed. */
  force?: boolean;
  now?: number;
  /**
   * Wait up to `timeoutMs` for a run holding the lock (default: skip at once), taking
   * over a lock left unchanged for `deadAfterMs` (`waitForLock`).
   */
  lockWait?: { deadAfterMs?: number; timeoutMs: number };
  /**
   * The stored records, read after the lock is taken (default: the month files).
   * The run changes the map but never a record in it, so a cache may hold them.
   */
  loadRecords?: () => Promise<Map<string, UsageRecord>>;
}

export type CollectResult = { skipped: 'locked' } | { skipped?: undefined; status: Status };

/**
 * One collector run: import transcripts, then take an endpoint snapshot if the
 * throttle allows. Endpoint failures are recorded in the status, never thrown.
 */
export async function collect(options: CollectOptions): Promise<CollectResult> {
  const startedAt = Date.now();
  let now = options.now ?? startedAt;
  const store = new Store(options.dataDir);
  await store.ensureDir();
  const release = options.lockWait
    ? await waitForLock(store.dir, options.lockWait.timeoutMs, options.lockWait.deadAfterMs)
    : await acquireLock(store.dir, now);
  if (!release)
    return { skipped: 'locked' };
  // The run happens after the wait: its readings must not predate the run it waited for.
  if (options.lockWait)
    now += Date.now() - startedAt;

  let status: Status = {};
  try {
    status = await store.loadStatus();
    const scanState = await store.loadScanState();
    // Writing its own format over a newer one would make the newer collector re-read
    // every transcript at its next run, back and forth (an unrebuilt Docker image).
    if (scanState.format > SCAN_FORMAT)
      throw new Error(`The data dir was written by a newer version of the collector (scan format ${scanState.format}, this one reads ${SCAN_FORMAT}): update or rebuild this copy`);
    const [records, events, sessions, settings] = await Promise.all([
      options.loadRecords ? options.loadRecords() : store.loadRecords(),
      store.loadEvents(),
      store.loadSessions(),
      store.loadSettings(),
    ]);

    // An older format re-reads every transcript still on disk once, so the
    // records imported before it gain the new fields (`mergeRecord` fills them).
    // Records whose transcripts are gone are kept as they are.
    const reread = scanState.format < SCAN_FORMAT;
    if (reread) {
      await store.backupRecords(`backup-format-${scanState.format}`);
      scanState.files = {};
    }
    const scan = await scanTranscripts(options.claudeDir, records, scanState.files, sessions, events, { full: reread || (options.fullScan ?? true), now });
    if (scan.filesRead > 0 || reread) {
      await store.saveRecords(records, scan.changedMonths);
      if (scan.sessionsChanged)
        await store.saveSessions(sessions);
      if (scan.eventsChanged)
        await store.saveEvents(events);
      // Written last: a crash before it only repeats the re-read.
      scanState.format = SCAN_FORMAT;
      await store.saveScanState(scanState);
    }
    status.lastRunAt = new Date(now).toISOString();
    status.messages = records.size;
    status.malformedLines = malformedLineCount(scanState.files);
    if (scan.claudeCodeVersion && (!status.claudeCodeVersion || compareVersions(scan.claudeCodeVersion, status.claudeCodeVersion) > 0))
      status.claudeCodeVersion = scan.claudeCodeVersion;

    // Kept when unreadable: the container cannot see the live file; host runs (`dev`, `collect`) read it.
    const subscriptionStartedAt = await readSubscriptionStart(options.claudeDir);
    if (subscriptionStartedAt)
      status.subscriptionStartedAt = subscriptionStartedAt;

    const lastAttempt = status.lastEndpointAttemptAt ? Date.parse(status.lastEndpointAttemptAt) : 0;
    const due = options.force || now - lastAttempt >= settings.throttleMinutes * 60_000;
    if (settings.endpointEnabled && due) {
      const credentials = await readCredentials(options.claudeDir, now);
      // Only a real request spends the throttle: unusable credentials cost a file read,
      // and the refreshed token must be tried at the next poll, not 15 minutes later.
      if (typeof credentials !== 'string')
        status.lastEndpointAttemptAt = status.lastRunAt;
      const snapshot = typeof credentials === 'string'
        ? credentials
        : await fetchUsage(credentials, status.claudeCodeVersion ?? FALLBACK_CLAUDE_CODE_VERSION, now, options.fetchImpl);
      if (typeof snapshot === 'string') {
        status.endpointResult = snapshot;
      }
      else {
        status.endpointResult = 'ok';
        await store.appendSnapshot(snapshot);
        const plan = planFromSubscription(snapshot.subscriptionType, snapshot.rateLimitTier);
        if (plan) {
          // Re-read: the dashboard may have changed settings during the endpoint call.
          const latest = await store.loadSettings();
          const planHistory = withDetectedPlan(latest.planHistory, plan, snapshot.ts);
          if (planHistory !== latest.planHistory)
            await store.saveSettings({ ...latest, planHistory: [...planHistory] });
        }
      }
    }

    delete status.lastError;
    await store.saveStatus(status);
    return { status };
  }
  catch (error) {
    // Leave a trace for the dashboard; file-system errors never contain the token.
    status.lastRunAt = new Date(now).toISOString();
    status.lastError = error instanceof Error ? error.message : String(error);
    await store.saveStatus(status).catch(() => {});
    throw error;
  }
  finally {
    await release();
  }
}
