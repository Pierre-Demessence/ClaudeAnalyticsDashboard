// @vitest-environment node
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Store } from './store.ts';

// Passes through, so a test can make one copy fail: no file reliably fails a real copy on every OS and filesystem.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, copyFile: vi.fn(actual.copyFile) };
});

describe('store', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cca-store-'));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it('removes its temp file when the write cannot replace the file', async () => {
    // A folder where the file should be makes the rename fail.
    await mkdir(join(dir, 'status.json', 'inside'), { recursive: true });
    await expect(new Store(dir).saveStatus({})).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['status.json']);
  });

  it('records the server port as the widget reads it', async () => {
    await new Store(dir).saveServerPort(5123);
    expect(JSON.parse(await readFile(join(dir, 'server.json'), 'utf8'))).toEqual({ port: 5123 });
  });

  it('removes its temp folder when a backup fails', async () => {
    await writeFile(join(dir, 'messages-2026-10.jsonl'), '{}\n');
    vi.mocked(copyFile).mockRejectedValueOnce(Object.assign(new Error('copy failed'), { code: 'EIO' }));
    await expect(new Store(dir).backupRecords('backup-format-1')).rejects.toThrow('copy failed');
    expect(await readdir(dir)).toEqual(['messages-2026-10.jsonl']);
  });

  describe('temp files left by a killed write', () => {
    const uuid = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

    it('removes the ones older than an hour when the folder is opened', async () => {
      await writeFile(join(dir, `messages-2026-10.jsonl.12.${uuid}.tmp`), 'half');
      await mkdir(join(dir, `backup-format-1.12.${uuid}.tmp`));
      await writeFile(join(dir, `backup-format-1.12.${uuid}.tmp`, 'messages-2026-10.jsonl'), 'half');
      await utimes(join(dir, `messages-2026-10.jsonl.12.${uuid}.tmp`), hoursAgo(2), hoursAgo(2));
      await utimes(join(dir, `backup-format-1.12.${uuid}.tmp`), hoursAgo(2), hoursAgo(2));
      await new Store(dir).ensureDir();
      expect(await readdir(dir)).toEqual([]);
    });

    it('keeps a recent one, which a run in progress may still write, and every file that is not a temp file', async () => {
      await writeFile(join(dir, `status.json.12.${uuid}.tmp`), 'being written');
      await writeFile(join(dir, 'notes.tmp'), 'mine');
      await utimes(join(dir, 'notes.tmp'), hoursAgo(5), hoursAgo(5));
      await new Store(dir).ensureDir();
      expect((await readdir(dir)).sort()).toEqual(['notes.tmp', `status.json.12.${uuid}.tmp`]);
    });
  });
});
