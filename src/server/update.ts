import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import type { Install } from '../core/types.ts';

import { isNewerRelease, isReleaseVersion } from '../core/versions.ts';

/** What `GET /api/version` reports, and what the update check needs to know about this server. */
export interface VersionInfo {
  /** Absent where nothing may ask npm: the answer then never holds a newer version. */
  checker?: UpdateChecker;
  install: Install;
  version: string;
}

const NPM_ROOT_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 10_000;
/** The registry's answer for one package is about 2 KB; a program streaming more is not it. */
const MAX_REPLY_BYTES = 64 * 1024;
const DAY_MS = 86_400_000;
/** How often the checker looks at its clock; a check runs only when the last one is a day old. */
const TICK_MS = 3_600_000;

/** Only these installs ask npm: README documents steps for them alone, so others get no notice. */
export function checksForUpdates(install: Install): boolean {
  return install === 'npm' || install === 'docker';
}

/** `npm root -g`: where this machine's global packages live, or undefined when npm does not answer. */
export function npmGlobalRoot(): Promise<string | undefined> {
  return new Promise((resolveRoot) => {
    // `npm` is `npm.cmd` on Windows, which only a shell starts; the command is a constant.
    execFile('npm root -g', { encoding: 'utf8', maxBuffer: 64 * 1024, shell: true, timeout: NPM_ROOT_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      resolveRoot(error ? undefined : stdout.trim().split(/\r?\n/).at(-1) || undefined);
    });
  });
}

/** The spelling two paths are compared in: symlinks resolved, and case ignored where the disk ignores it. */
function canonical(path: string): string {
  let real = path;
  try {
    real = realpathSync(path);
  }
  catch {}
  return process.platform === 'win32' ? resolve(real).toLowerCase() : resolve(real);
}

export interface DetectOptions {
  /** `CCA_INSTALL` is set by the Dockerfile (`docker`) and docker-compose.yml (`clone`). */
  env: { CCA_INSTALL?: string };
  /** The package's name: it sits under `<npm root -g>/<name>` when installed globally. */
  name: string;
  npmRoot: () => Promise<string | undefined>;
  /** The folder holding this package's `package.json`. */
  packageRoot: string;
}

/** `npm` only when this package sits where `npm install -g` puts it; `npm root -g` runs only for a path that could be. */
export async function detectInstall({ name, env, npmRoot, packageRoot }: DetectOptions): Promise<Install> {
  if (env.CCA_INSTALL === 'docker' || env.CCA_INSTALL === 'clone')
    return env.CCA_INSTALL;
  if (!packageRoot.split(/[\\/]/).includes('node_modules'))
    return 'other';
  const global = await npmRoot();
  return global && canonical(packageRoot) === canonical(resolve(global, name)) ? 'npm' : 'other';
}

/** The body of `response` as text, or undefined once it holds more than `maxBytes`. */
async function readCapped(response: Response, maxBytes: number): Promise<string | undefined> {
  if (!response.body)
    return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done)
      return text + decoder.decode();
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export interface UpdateCheckerOptions {
  /** The running release. */
  current: string;
  fetch?: typeof fetch;
  /** Whether the user's setting allows a check; read before each one that is due. */
  isEnabled: () => Promise<boolean>;
  /** The package's name, which is its path in the registry. */
  name: string;
  now?: () => number;
}

/**
 * Asks the npm registry which release is the latest: once at start, then once a day. It sends
 * a single GET with no identifier, keeps only a well-formed `x.y.z` in memory, and does not
 * retry a failure before the next day.
 */
export class UpdateChecker {
  readonly #current: string;
  readonly #fetch: typeof fetch;
  readonly #isEnabled: () => Promise<boolean>;
  #lastAttemptAt: number | undefined;
  #latest: string | undefined;
  readonly #now: () => number;
  #running: Promise<void> | undefined;
  #timer: NodeJS.Timeout | undefined;
  readonly #url: string;

  constructor({ name, current, fetch: fetchImpl = fetch, isEnabled, now = Date.now }: UpdateCheckerOptions) {
    this.#current = current;
    this.#fetch = fetchImpl;
    this.#isEnabled = isEnabled;
    this.#now = now;
    this.#url = `https://registry.npmjs.org/${name}/latest`;
  }

  /** Runs a check when the setting is on and none ran in the last day; never rejects. */
  check(): Promise<void> {
    this.#running ??= this.#run().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  /** The latest release, only when it is newer than the running one. */
  newer(): string | undefined {
    return this.#latest && isNewerRelease(this.#latest, this.#current) ? this.#latest : undefined;
  }

  /** Checks now, then looks again every hour; a check still runs only when the last is a day old. */
  start(): void {
    if (this.#timer)
      return;
    void this.check();
    this.#timer = setInterval(() => void this.check(), TICK_MS);
    this.#timer.unref();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  async #fetchLatest(): Promise<string | undefined> {
    const response = await this.#fetch(this.#url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const text = await readCapped(response, MAX_REPLY_BYTES);
    const version = (text === undefined ? null : JSON.parse(text) as { version?: unknown } | null)?.version;
    return isReleaseVersion(version) ? version : undefined;
  }

  async #run(): Promise<void> {
    const now = this.#now();
    if (this.#lastAttemptAt !== undefined && now - this.#lastAttemptAt < DAY_MS)
      return;
    if (!await this.#isEnabled().catch(() => false))
      return;
    // Recorded before the request, so a failure waits for the next day like a success.
    this.#lastAttemptAt = now;
    try {
      this.#latest = await this.#fetchLatest() ?? this.#latest;
    }
    catch {}
  }
}
