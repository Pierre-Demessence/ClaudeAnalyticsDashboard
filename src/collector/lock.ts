import { randomUUID } from 'node:crypto';
import { readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A run takes seconds; an older lock was left by a crashed run. */
const STALE_MS = 2 * 60_000;
/** How often a holder touches its lock, so a waiter can tell it from a lock nobody holds. */
const HEARTBEAT_MS = 5_000;
/**
 * A lock left unchanged this long, as a waiter watches it, has no live holder (a container
 * stopped mid-run). Four missed heartbeats: a busy event loop delays one, not four.
 */
export const DEAD_LOCK_MS = 20_000;

/**
 * Takes the data-dir lock; returns a release function, or null if another run
 * holds it. The lock file holds an owner token, so a run whose stale lock was
 * taken over never deletes the new owner's lock. While held, its time is
 * refreshed every `heartbeatMs`.
 */
export async function acquireLock(dir: string, now = Date.now(), heartbeatMs = HEARTBEAT_MS): Promise<(() => Promise<void>) | null> {
  const path = join(dir, 'lock');
  const token = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(path, token, { flag: 'wx' });
      const heartbeat = setInterval(() => void touchIfOwned(path, token).catch(() => {}), heartbeatMs);
      heartbeat.unref();
      return async () => {
        clearInterval(heartbeat);
        const owner = await readFile(path, 'utf8').catch(() => undefined);
        if (owner === token)
          await rm(path, { force: true });
      };
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
        throw error;
      const info = await stat(path).catch(() => undefined);
      if (info && now - info.mtimeMs < STALE_MS)
        return null;
      await rm(path, { force: true });
    }
  }
  return null;
}

async function touchIfOwned(path: string, token: string): Promise<void> {
  if (await readFile(path, 'utf8') === token) {
    const time = new Date();
    await utimes(path, time, time);
  }
}

/** The lock's owner token and time, or undefined when there is no lock. */
async function lockState(path: string): Promise<string | undefined> {
  try {
    const [owner, info] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
    return `${owner}@${info.mtimeMs}`;
  }
  catch {
    return undefined;
  }
}

/**
 * Like `acquireLock`, but waits up to `timeoutMs` for the current holder. A lock that
 * stays unchanged for `deadAfterMs` of this wait is taken over: its holder stopped
 * keeping it alive. That check reads only the waiter's own clock, so a skewed clock on
 * the other side of a Docker bind mount cannot make a live lock look dead.
 */
export async function waitForLock(dir: string, timeoutMs: number, deadAfterMs = DEAD_LOCK_MS): Promise<(() => Promise<void>) | null> {
  const path = join(dir, 'lock');
  const deadline = Date.now() + timeoutMs;
  let seen: string | undefined;
  let seenSince = Date.now();
  for (;;) {
    const release = await acquireLock(dir);
    if (release || Date.now() >= deadline)
      return release;
    const state = await lockState(path);
    if (state !== seen) {
      seen = state;
      seenSince = Date.now();
    }
    else if (state !== undefined && Date.now() - seenSince >= deadAfterMs) {
      // Read again just before: a holder that came back to life must keep its lock.
      if (await lockState(path) === seen)
        await rm(path, { force: true });
      continue;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
