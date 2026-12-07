/**
 * Run by the Release workflow with the version it was given (`node scripts/release-prepare.ts X.Y.Z`): writes the
 * version into `package.json`, `package-lock.json`, `widget/Cargo.toml` and `widget/Cargo.lock`, and turns
 * CHANGELOG.md's Unreleased section into it. Changes nothing unless the version follows `package.json`'s and
 * Unreleased has lines. Run locally, it shows the release commit before a release.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { changelogSection } from './release-check.ts';

const repo = join(import.meta.dirname, '..');

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parts(version: string): number[] {
  const match = VERSION.exec(version);
  if (!match)
    throw new Error(`Expected a version like 1.2.3, got "${version}".`);
  return match.slice(1).map(Number);
}

/**
 * Fails unless `next` is the version right after `current`: its next patch, minor or major. A typo (0.60.0 for
 * 0.6.0) would otherwise become a permanent tag and npm version.
 */
export function checkVersion(next: string, current: string): void {
  parts(next);
  const [major, minor, patch] = parts(current);
  const allowed = [`${major}.${minor}.${patch + 1}`, `${major}.${minor + 1}.0`, `${major + 1}.0.0`];
  if (!allowed.includes(next))
    throw new Error(`Version ${next} does not follow ${current}: expected ${allowed.join(', ')}.`);
}

/** Replaces the version after `prefix`, failing unless it matches exactly once. */
function replaceVersion(text: string, prefix: RegExp, version: string, file: string): string {
  const pattern = new RegExp(`(${prefix.source})"[^"]+"`, 'gm');
  const found = text.match(pattern)?.length ?? 0;
  if (found !== 1)
    throw new Error(`Expected one version line to change in ${file}, found ${found}.`);
  return text.replace(pattern, `$1"${version}"`);
}

/** The top-level `"version"` of `package.json` or `package-lock.json`, the only key indented by two spaces. */
export function setPackageVersion(text: string, version: string, file: string): string {
  return replaceVersion(text, /^ {2}"version": /, version, file);
}

/** Both versions of `package-lock.json`: the top-level one and the root package's, under `"packages": { "": … }`. */
export function setLockVersion(text: string, version: string): string {
  const top = setPackageVersion(text, version, 'package-lock.json');
  return replaceVersion(top, /"": \{\s*"name": "claude-analytics-dashboard",\s*"version": /, version, 'package-lock.json');
}

/** The widget's version, in `Cargo.toml` and in `Cargo.lock`. */
export function setWidgetVersion(text: string, version: string, file: string): string {
  return replaceVersion(text, /name = "cca-widget"\r?\nversion = /, version, file);
}

/** Turns the Unreleased section into `version`, leaving an empty Unreleased above it, and moves the compare links. */
export function releaseChangelog(changelog: string, version: string, previous: string): string {
  changelogSection(changelog, 'Unreleased');
  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  const link = new RegExp(`^\\[Unreleased\\]: (\\S+)/compare/v${previous.replaceAll('.', '\\.')}\\.\\.\\.HEAD$`, 'm');
  const base = link.exec(changelog)?.[1];
  if (!base)
    throw new Error(`CHANGELOG.md has no "[Unreleased]: …/compare/v${previous}...HEAD" link.`);
  return changelog
    .replace(/^## \[Unreleased\][ \t]*$/m, `## [Unreleased]${eol}${eol}## [${version}]`)
    .replace(link, `[Unreleased]: ${base}/compare/v${version}...HEAD${eol}[${version}]: ${base}/compare/v${previous}...v${version}`);
}

function main(): void {
  const version = process.argv[2] ?? '';
  const read = (path: string): string => readFileSync(join(repo, path), 'utf8');
  const current = (JSON.parse(read('package.json')) as { version: string }).version;
  checkVersion(version, current);

  // Every file is computed before any is written, so a failure leaves the tree as it was.
  const files: Record<string, string> = {
    'CHANGELOG.md': releaseChangelog(read('CHANGELOG.md'), version, current),
    'package-lock.json': setLockVersion(read('package-lock.json'), version),
    'package.json': setPackageVersion(read('package.json'), version, 'package.json'),
    'widget/Cargo.lock': setWidgetVersion(read('widget/Cargo.lock'), version, 'widget/Cargo.lock'),
    'widget/Cargo.toml': setWidgetVersion(read('widget/Cargo.toml'), version, 'widget/Cargo.toml'),
  };
  for (const [path, text] of Object.entries(files))
    writeFileSync(join(repo, path), text);
}

if (import.meta.main) {
  try {
    main();
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
