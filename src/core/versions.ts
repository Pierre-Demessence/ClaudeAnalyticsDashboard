import type { Install } from './types.ts';

/** Compares dotted version strings numerically. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0)
      return diff;
  }
  return 0;
}

const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;

/** True for a plain `x.y.z` release: no prerelease tag, build metadata, `v` prefix or missing part. */
export function isReleaseVersion(text: unknown): text is string {
  return typeof text === 'string' && RELEASE_VERSION.test(text);
}

/** Only these installs check for updates: the README documents steps for them alone, so others get the version line and no notice. */
export function checksForUpdates(install: Install): boolean {
  return install === 'npm' || install === 'docker';
}

/** True when `latest` is a release after `current`; false when either is not a plain release. */
export function isNewerRelease(latest: string, current: string): boolean {
  return isReleaseVersion(latest) && isReleaseVersion(current) && compareVersions(latest, current) > 0;
}
