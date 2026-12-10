// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectInstall, installedVersion, installGlobally, NpmError, npmFailureReason, UpdateChecker, Updater } from './update.ts';

const NAME = 'claude-analytics-dashboard';
const DAY = 86_400_000;

describe('detectInstall', () => {
  const detect = (packageRoot: string, env: { CCA_INSTALL?: string }, npmRoot: () => Promise<string | undefined>) =>
    detectInstall({ name: NAME, env, npmRoot, packageRoot });

  it('trusts the marker of the Docker image and of the Traefik setup, without asking npm', async () => {
    const npmRoot = vi.fn(async () => '/usr/lib/node_modules');
    expect(await detect('/app', { CCA_INSTALL: 'docker' }, npmRoot)).toBe('docker');
    expect(await detect('/app', { CCA_INSTALL: 'clone' }, npmRoot)).toBe('clone');
    expect(npmRoot).not.toHaveBeenCalled();
  });

  it('is npm when the package sits under the global root', async () => {
    const root = resolve('/usr/lib/node_modules');
    expect(await detect(resolve(root, NAME), {}, async () => root)).toBe('npm');
  });

  it('ignores an unknown marker', async () => {
    expect(await detect('/home/me/clone', { CCA_INSTALL: 'whatever' }, async () => '/usr/lib/node_modules')).toBe('other');
  });

  it('is other for a folder that is not in a node_modules, without asking npm', async () => {
    const npmRoot = vi.fn(async () => '/usr/lib/node_modules');
    expect(await detect(resolve('/home/me/claude-analytics-dashboard'), {}, npmRoot)).toBe('other');
    expect(npmRoot).not.toHaveBeenCalled();
  });

  it('is other for a project-local install, an npx cache or another global root', async () => {
    const global = resolve('/usr/lib/node_modules');
    expect(await detect(resolve('/home/me/app/node_modules', NAME), {}, async () => global)).toBe('other');
    expect(await detect(resolve('/home/me/.npm/_npx/abc/node_modules', NAME), {}, async () => global)).toBe('other');
    expect(await detect(resolve('/opt/other/node_modules', NAME), {}, async () => global)).toBe('other');
  });

  it('is other when the package sits under the global root but is not at its place in it', async () => {
    const global = resolve('/usr/lib/node_modules');
    expect(await detect(resolve(global, 'some-package', 'node_modules', NAME), {}, async () => global)).toBe('other');
  });

  it('resolves a global root that is a symlink, as a version manager lays it out', async () => {
    const work = mkdtempSync(join(tmpdir(), 'cca-detect-'));
    try {
      const real = join(work, 'versions', 'node_modules');
      mkdirSync(join(real, NAME), { recursive: true });
      // The global root is a link to the real folder; the server runs from the real path.
      const link = join(work, 'current');
      try {
        symlinkSync(real, link, 'junction');
      }
      catch {
        return;
      }
      expect(await detect(join(real, NAME), {}, async () => link)).toBe('npm');
    }
    finally {
      rmSync(work, { force: true, recursive: true });
    }
  });

  it('is other when npm does not answer', async () => {
    expect(await detect(resolve('/usr/lib/node_modules', NAME), {}, async () => undefined)).toBe('other');
  });
});

describe('updateChecker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const reply = (body: unknown, init?: ResponseInit) => new Response(typeof body === 'string' ? body : JSON.stringify(body), init);

  function setup({ enabled = true, response = () => reply({ version: '0.7.0' }) }: { enabled?: boolean; response?: () => Response | Promise<Response> } = {}) {
    const clock = { now: 1_000_000 };
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => response());
    const state = { enabled };
    const checker = new UpdateChecker({
      name: NAME,
      current: '0.6.2',
      fetch: fetchMock as typeof fetch,
      isEnabled: async () => state.enabled,
      now: () => clock.now,
    });
    return { checker, clock, fetchMock, state };
  }

  it('sends one GET to the registry, with nothing but an Accept header', async () => {
    const { checker, fetchMock } = setup();
    await checker.check();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`https://registry.npmjs.org/${NAME}/latest`);
    expect(init?.method).toBeUndefined();
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toEqual({ Accept: 'application/json' });
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the latest version only when it is newer than the running one', async () => {
    const { checker } = setup();
    expect(checker.newer()).toBeUndefined();
    await checker.check();
    expect(checker.newer()).toBe('0.7.0');

    const same = setup({ response: () => reply({ version: '0.6.2' }) });
    await same.checker.check();
    expect(same.checker.newer()).toBeUndefined();
  });

  it.each([
    ['a prerelease', { version: '0.7.0-beta.1' }],
    ['a v prefix', { version: 'v0.7.0' }],
    ['a missing part', { version: '0.7' }],
    ['a number', { version: 7 }],
    ['no version', { name: NAME }],
    ['a list', ['0.7.0']],
    ['null', null],
    ['text that is not JSON', 'not json'],
  ])('keeps nothing from an answer with %s', async (_label, body) => {
    const { checker } = setup({ response: () => reply(body as string) });
    await checker.check();
    expect(checker.newer()).toBeUndefined();
  });

  it('keeps nothing from a failed request or an error status, and shows no error', async () => {
    for (const response of [() => reply({ version: '0.7.0' }, { status: 500 }), () => reply({ version: '0.7.0' }, { status: 404 })]) {
      const { checker } = setup({ response });
      await expect(checker.check()).resolves.toBeUndefined();
      expect(checker.newer()).toBeUndefined();
    }
    const down = setup({ response: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(down.checker.check()).resolves.toBeUndefined();
    expect(down.checker.newer()).toBeUndefined();
  });

  it('refuses an answer larger than 64 KB', async () => {
    const { checker } = setup({ response: () => reply(JSON.stringify({ padding: 'x'.repeat(70_000), version: '0.7.0' })) });
    await checker.check();
    expect(checker.newer()).toBeUndefined();
  });

  it('treats an unreadable setting as off', async () => {
    const fetchMock = vi.fn(async () => reply({ version: '0.7.0' }));
    const checker = new UpdateChecker({ name: NAME, current: '0.6.2', fetch: fetchMock as typeof fetch, isEnabled: () => Promise.reject(new Error('settings.json is broken')) });
    await expect(checker.check()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not check while the setting is off, and checks once it is on', async () => {
    const { checker, fetchMock, state } = setup({ enabled: false });
    await checker.check();
    expect(fetchMock).not.toHaveBeenCalled();
    state.enabled = true;
    await checker.check();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(checker.newer()).toBe('0.7.0');
  });

  it('checks at most once a day, a failure included', async () => {
    const { checker, clock, fetchMock } = setup({ response: () => reply({}, { status: 503 }) });
    await checker.check();
    clock.now += DAY - 1;
    await checker.check();
    await checker.check();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clock.now += 1;
    await checker.check();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  describe('checkNow', () => {
    it('asks npm whatever the age of the last check', async () => {
      const { checker, clock, fetchMock } = setup();
      await checker.check();
      clock.now += 10_000;
      await expect(checker.checkNow()).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('asks npm once when a daily check is due', async () => {
      const { checker, fetchMock } = setup();
      await expect(checker.checkNow()).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(checker.newer()).toBe('0.7.0');
    });

    it('reuses the answer of a request made in the last 10 seconds', async () => {
      const { checker, clock, fetchMock } = setup();
      await checker.checkNow();
      clock.now += 9_999;
      await checker.checkNow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      clock.now += 1;
      await checker.checkNow();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('joins a request that is already running', async () => {
      let release: (value: Response) => void = () => {};
      const pending = new Promise<Response>((resolve) => {
        release = resolve;
      });
      const { checker, fetchMock } = setup({ response: () => pending });
      const first = checker.checkNow();
      const second = checker.checkNow();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      release(reply({ version: '0.7.0' }));
      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('resolves to false when npm did not answer, and to true after a request that did', async () => {
      let ok = false;
      const { checker, clock } = setup({ response: () => ok ? reply({ version: '0.7.0' }) : reply({}, { status: 503 }) });
      await expect(checker.checkNow()).resolves.toBe(false);
      expect(checker.newer()).toBeUndefined();
      ok = true;
      clock.now += 10_000;
      await expect(checker.checkNow()).resolves.toBe(true);
      expect(checker.newer()).toBe('0.7.0');
    });

    it('does not ask npm while the setting is off', async () => {
      const { checker, fetchMock } = setup({ enabled: false });
      await checker.checkNow();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('keeps the version found before when a later check fails', async () => {
    let ok = true;
    const { checker, clock } = setup({ response: () => ok ? reply({ version: '0.7.0' }) : reply({}, { status: 500 }) });
    await checker.check();
    ok = false;
    clock.now += DAY;
    await checker.check();
    expect(checker.newer()).toBe('0.7.0');
  });

  it('joins a check that is already running', async () => {
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const { checker, fetchMock } = setup({ response: () => pending });
    const first = checker.check();
    const second = checker.check();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release(reply({ version: '0.7.0' }));
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('checks at start, then at the first hourly look that finds the last check a day old', async () => {
    vi.useFakeTimers();
    const { checker, clock, fetchMock } = setup();
    checker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock.now += 23 * 3_600_000;
    await vi.advanceTimersByTimeAsync(23 * 3_600_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock.now += 3_600_000;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    checker.stop();
    clock.now += 2 * DAY;
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('starts only once', async () => {
    vi.useFakeTimers();
    const { checker, fetchMock } = setup();
    checker.start();
    checker.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    checker.stop();
  });
});

describe('npmFailureReason', () => {
  const reason = (output: string, extra: Partial<{ code: number | string; timedOut: boolean }> = {}) =>
    npmFailureReason(new NpmError({ output, timedOut: false, ...extra }));

  it('names a missing right in plain words, by code or by npm\'s output', () => {
    expect(reason('', { code: 'EACCES' })).toBe('npm needs admin rights');
    expect(reason('npm error code EPERM\nnpm error syscall rename')).toBe('npm needs admin rights');
  });

  it('names a missing npm', () => {
    expect(reason('', { code: 'ENOENT' })).toBe('npm could not start');
  });

  it('names the timeout', () => {
    expect(reason('', { timedOut: true })).toBe('npm took more than 5 minutes');
  });

  it('takes npm\'s first line that says what failed, skipping the ones that only name a field', () => {
    const output = 'npm error code ETARGET\nnpm error notarget No matching version found for claude-analytics-dashboard@0.7.0.\nnpm error notarget In most cases you or one of your dependencies are requesting';
    expect(reason(output)).toBe('No matching version found for claude-analytics-dashboard@0.7.0.');
    expect(reason('npm ERR! network request failed\r\nnpm ERR! A complete log')).toBe('network request failed');
  });

  it('has a plain fallback when npm said nothing usable', () => {
    expect(reason('')).toBe('npm could not install it');
    expect(reason('npm error code E404')).toBe('npm could not install it');
  });

  it('keeps a long line short', () => {
    expect(reason(`npm error ${'x'.repeat(500)}`)).toHaveLength(200);
  });
});

describe('installGlobally', () => {
  it('refuses a name or a version that is not plain, before running anything', async () => {
    await expect(installGlobally(NAME, '0.7.0; calc')).rejects.toThrow('Not a package name');
    await expect(installGlobally(NAME, '0.7.0-beta.1')).rejects.toThrow('Not a package name');
    await expect(installGlobally('a b', '0.7.0')).rejects.toThrow('Not a package name');
    await expect(installGlobally('a&calc', '0.7.0')).rejects.toThrow('Not a package name');
  });
});

describe('updater', () => {
  const setup = (overrides: Partial<ConstructorParameters<typeof Updater>[0]> = {}) => {
    const calls: string[] = [];
    const restart = vi.fn(() => calls.push('restart'));
    const runNpm = vi.fn(async (name: string, version: string) => {
      calls.push(`npm ${name}@${version}`);
    });
    const updater = new Updater({ name: NAME, restart, runNpm, installedVersion: async () => '0.7.0', ...overrides });
    return { calls, restart, runNpm, updater };
  };

  it('installs the release, then restarts on it', async () => {
    const { calls, updater } = setup();
    await updater.update('0.7.0');
    expect(calls).toEqual([`npm ${NAME}@0.7.0`, 'restart']);
  });

  it('reports why npm failed and does not restart', async () => {
    const { restart, updater } = setup({ runNpm: async () => Promise.reject(new NpmError({ code: 'EACCES', output: '', timedOut: false })) });
    await expect(updater.update('0.7.0')).rejects.toMatchObject({ kind: 'failed', message: 'npm needs admin rights' });
    expect(restart).not.toHaveBeenCalled();
  });

  it('reports a run that could not start npm', async () => {
    const { updater } = setup({ runNpm: async () => Promise.reject(new Error('spawn npm ENOENT')) });
    await expect(updater.update('0.7.0')).rejects.toMatchObject({ kind: 'failed', message: 'npm could not start' });
  });

  it('does not restart when the folder still holds another release, or cannot be read', async () => {
    const stale = setup({ installedVersion: async () => '0.6.3' });
    await expect(stale.updater.update('0.7.0')).rejects.toMatchObject({ kind: 'failed', message: 'npm finished, but 0.7.0 is not installed' });
    expect(stale.restart).not.toHaveBeenCalled();
    const unreadable = setup({ installedVersion: async () => Promise.reject(new Error('ENOENT')) });
    await expect(unreadable.updater.update('0.7.0')).rejects.toMatchObject({ kind: 'failed' });
  });

  it('runs one update at a time, and again after a failure', async () => {
    let release = () => {};
    const slow = setup({ runNpm: async () => new Promise<void>((resolve) => {
      release = resolve;
    }) });
    const first = slow.updater.update('0.7.0');
    await expect(slow.updater.update('0.7.0')).rejects.toMatchObject({ kind: 'busy' });
    release();
    await first;

    const failing = setup({ runNpm: vi.fn().mockRejectedValueOnce(new NpmError({ output: '', timedOut: false })).mockResolvedValue(undefined) });
    await expect(failing.updater.update('0.7.0')).rejects.toMatchObject({ kind: 'failed' });
    await failing.updater.update('0.7.0');
    expect(failing.restart).toHaveBeenCalledTimes(1);
  });

  it('stays busy once it succeeded, saying the update is installed: the restart ends this server', async () => {
    const { updater } = setup();
    await updater.update('0.7.0');
    await expect(updater.update('0.7.0')).rejects.toMatchObject({ kind: 'busy', message: expect.stringContaining('installed') });
  });

  it('can run again when the restart itself throws', async () => {
    const restart = vi.fn().mockImplementationOnce(() => {
      throw new Error('spawn failed');
    });
    const { updater } = setup({ restart });
    await expect(updater.update('0.7.0')).rejects.toThrow('spawn failed');
    await updater.update('0.7.0');
    expect(restart).toHaveBeenCalledTimes(2);
  });
});

describe('installedVersion', () => {
  it('reads the version now in the package folder', async () => {
    const work = mkdtempSync(join(tmpdir(), 'cca-installed-'));
    try {
      writeFileSync(join(work, 'package.json'), JSON.stringify({ version: '0.7.0' }));
      expect(await installedVersion(work)).toBe('0.7.0');
      writeFileSync(join(work, 'package.json'), JSON.stringify({ version: '0.8.0-beta.1' }));
      expect(await installedVersion(work)).toBeUndefined();
    }
    finally {
      rmSync(work, { force: true, recursive: true });
    }
  });
});
