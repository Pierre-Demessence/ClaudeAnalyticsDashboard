import type { ChildProcess, ExecFileException } from 'node:child_process';

import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';

import type { Install } from '../core/types.ts';

import { isNewerRelease, isReleaseVersion } from '../core/versions.ts';

/** What `GET /api/version` reports, and what the update check needs to know about this server. */
export interface VersionInfo {
  /** Absent where nothing may ask npm: the answer then never holds a newer version. */
  checker?: UpdateChecker;
  install: Install;
  /** Installs a newer release on a global npm install; absent elsewhere, where the route answers 409. */
  updater?: Updater;
  version: string;
}

const NPM_ROOT_TIMEOUT_MS = 10_000;
const CHECK_TIMEOUT_MS = 10_000;
/** The registry's answer for one package is about 2 KB; a program streaming more is not it. */
const MAX_REPLY_BYTES = 64 * 1024;
const DAY_MS = 86_400_000;
/** The least time between two requests, even when the user asks for one: a repeated click reuses the last answer. */
const MANUAL_GAP_MS = 10_000;
/** How often the checker looks at its clock; a check runs only when the last one is a day old. */
const TICK_MS = 3_600_000;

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
  #failed = false;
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
    this.#running ??= this.#run(DAY_MS).finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  /**
   * Asks npm now, whatever the last check's age, for the user's request; a click right after
   * another request reuses its answer. Resolves to whether the last request to npm was read
   * (true before any), and never rejects. The caller checks the setting.
   */
  async checkNow(): Promise<boolean> {
    // A run already going (or one due) finishes first, so a click never starts a second request beside it.
    await this.check();
    this.#running ??= this.#run(MANUAL_GAP_MS).finally(() => {
      this.#running = undefined;
    });
    await this.#running;
    return !this.#failed;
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

  async #run(minGapMs: number): Promise<void> {
    const now = this.#now();
    if (this.#lastAttemptAt !== undefined && now - this.#lastAttemptAt < minGapMs)
      return;
    if (!await this.#isEnabled().catch(() => false))
      return;
    // Recorded before the request, so a failure waits for the next day like a success.
    this.#lastAttemptAt = now;
    try {
      const latest = await this.#fetchLatest();
      this.#failed = latest === undefined;
      this.#latest = latest ?? this.#latest;
    }
    catch {
      this.#failed = true;
    }
  }
}

const NPM_INSTALL_TIMEOUT_MS = 5 * 60_000;
const MAX_NPM_OUTPUT_BYTES = 1024 * 1024;
const MAX_REASON_CHARS = 200;
/** npm's own words for what failed: its lines that only name a field are skipped. */
const NPM_ERROR_LINE = /^npm (?:error|ERR!)\s+(?!(?:code|dest|errno|path|syscall)\s)(?:notarget\s+)?(\S.*)$/;

/** What a failed `npm install -g` leaves: enough to tell the user why. */
export class NpmError extends Error {
  readonly code: number | string | undefined;
  readonly output: string;
  readonly timedOut: boolean;

  constructor({ code, output, timedOut }: { code?: number | string; output: string; timedOut: boolean }) {
    super('npm install failed');
    this.code = code;
    this.output = output;
    this.timedOut = timedOut;
  }
}

/** One line for the dialog: the lack of rights and the timeout in plain words, else npm's first error line. */
export function npmFailureReason({ code, output, timedOut }: NpmError): string {
  if (timedOut)
    return 'npm took more than 5 minutes';
  if (code === 'ENOENT')
    return 'npm could not start';
  if (code === 'EACCES' || code === 'EPERM' || /\b(?:EACCES|EPERM)\b/.test(output))
    return 'npm needs admin rights';
  for (const line of output.split(/\r?\n/)) {
    const reason = NPM_ERROR_LINE.exec(line.trim())?.[1];
    if (reason)
      return reason.slice(0, MAX_REASON_CHARS);
  }
  return 'npm could not install it';
}

/** Ends `child` and what it started: on Windows `cmd.exe` runs npm as a child that a plain kill leaves behind. */
function endProcessTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid !== undefined)
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else
    child.kill();
}

/**
 * `npm install -g <name>@<version>`: both are checked, since on Windows the command is one string
 * that a shell reads (`npm` is `npm.cmd`). No input from a request reaches it.
 */
export function installGlobally(name: string, version: string): Promise<void> {
  if (!/^[\w.-]+$/.test(name) || !isReleaseVersion(version))
    return Promise.reject(new Error('Not a package name and release version'));
  const args = ['install', '-g', `${name}@${version}`, '--no-audit', '--no-fund'];
  return new Promise((resolveRun, rejectRun) => {
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const done = (error: ExecFileException | null, stdout: string, stderr: string) => {
      clearTimeout(timer);
      if (error)
        rejectRun(new NpmError({ code: error.code ?? undefined, output: `${stderr}\n${stdout}`, timedOut }));
      else
        resolveRun();
    };
    const options = { encoding: 'utf8', maxBuffer: MAX_NPM_OUTPUT_BYTES, windowsHide: true } as const;
    const child = process.platform === 'win32'
      ? execFile(`npm ${args.join(' ')}`, { ...options, shell: true }, done)
      : execFile('npm', args, options, done);
    // `execFile`'s own timeout would end the shell on Windows and leave npm running in the global folder.
    timer = setTimeout(() => {
      timedOut = true;
      endProcessTree(child);
    }, NPM_INSTALL_TIMEOUT_MS);
    // Nobody can answer a prompt: a closed input makes npm fail instead of wait.
    child.stdin?.end();
  });
}

/** The version of the package whose files sit in `packageRoot`, read now (the running code holds the old one). */
export async function installedVersion(packageRoot: string): Promise<string | undefined> {
  const { version } = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')) as { version?: unknown };
  return isReleaseVersion(version) ? version : undefined;
}

/** `busy`: another update runs, or one already succeeded and the server is about to restart. `failed`: `message` is why. */
export class UpdateError extends Error {
  readonly kind: 'busy' | 'failed';

  constructor(kind: 'busy' | 'failed', message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface UpdaterOptions {
  /** Reads the version now in the package's folder. */
  installedVersion: () => Promise<string | undefined>;
  /** The package's name. */
  name: string;
  /** Starts the installed release, which stops this server. */
  runNpm?: typeof installGlobally;
  restart: () => void;
}

/** Installs a release over this global npm install, then starts it; one run at a time. */
export class Updater {
  #installed = false;
  readonly #options: UpdaterOptions;
  #running = false;

  constructor(options: UpdaterOptions) {
    this.#options = options;
  }

  /** Throws `UpdateError`. After a success it stays busy: the restart ends this server. */
  async update(latest: string): Promise<void> {
    if (this.#running)
      throw new UpdateError('busy', this.#installed ? 'The update is installed: restart the dashboard to use it' : 'An update is already running');
    this.#running = true;
    try {
      await (this.#options.runNpm ?? installGlobally)(this.#options.name, latest).catch((error: unknown) => {
        throw new UpdateError('failed', error instanceof NpmError ? npmFailureReason(error) : 'npm could not start');
      });
      // npm can exit 0 without having put this release in place (a cached older one, a refused version).
      if (await this.#options.installedVersion().catch(() => undefined) !== latest)
        throw new UpdateError('failed', `npm finished, but ${latest} is not installed`);
      this.#installed = true;
      this.#options.restart();
    }
    catch (error) {
      this.#installed = false;
      this.#running = false;
      throw error;
    }
  }
}
