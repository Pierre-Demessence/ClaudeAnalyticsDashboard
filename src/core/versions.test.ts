import { describe, expect, it } from 'vitest';

import { checksForUpdates, compareVersions, isNewerRelease, isReleaseVersion } from './versions.ts';

describe('compareVersions', () => {
  it('compares numerically', () => {
    expect(compareVersions('2.1.300', '2.1.287')).toBeGreaterThan(0);
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2.1', '2.1.0')).toBe(0);
  });
});

describe('checksForUpdates', () => {
  it('is true for a global npm install and the Docker image only', () => {
    expect(checksForUpdates('npm')).toBe(true);
    expect(checksForUpdates('docker')).toBe(true);
    expect(checksForUpdates('clone')).toBe(false);
    expect(checksForUpdates('other')).toBe(false);
  });
});

describe('isReleaseVersion', () => {
  it('accepts x.y.z only', () => {
    expect(isReleaseVersion('0.6.2')).toBe(true);
    expect(isReleaseVersion('10.20.30')).toBe(true);
    for (const text of ['0.6', '0.6.2.1', 'v0.6.2', '0.7.0-beta.1', '0.6.2+build', ' 0.6.2', '0.6.x', '', '1.2.3\n', 6, null, undefined])
      expect(isReleaseVersion(text)).toBe(false);
  });
});

describe('isNewerRelease', () => {
  it('compares by number, not by text', () => {
    expect(isNewerRelease('0.10.0', '0.9.9')).toBe(true);
    expect(isNewerRelease('0.6.2', '0.6.2')).toBe(false);
    expect(isNewerRelease('0.6.1', '0.6.2')).toBe(false);
  });

  it('is false when either side is not a plain release', () => {
    expect(isNewerRelease('0.7.0-beta.1', '0.6.2')).toBe(false);
    expect(isNewerRelease('0.7.0', 'dev')).toBe(false);
  });
});
