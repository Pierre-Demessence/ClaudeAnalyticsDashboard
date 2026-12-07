// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { checkVersion, releaseChangelog, setLockVersion, setPackageVersion, setWidgetVersion } from './release-prepare.ts';

const changelog = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '### Added',
  '',
  '- next',
  '',
  '## [1.2.0]',
  '',
  '- a fix',
  '',
  '[Unreleased]: https://example.com/compare/v1.2.0...HEAD',
  '[1.2.0]: https://example.com/compare/v1.1.0...v1.2.0',
  '',
].join('\n');

describe('checkVersion', () => {
  it('accepts the next patch, minor or major', () => {
    expect(() => checkVersion('1.2.10', '1.2.9')).not.toThrow();
    expect(() => checkVersion('1.3.0', '1.2.9')).not.toThrow();
    expect(() => checkVersion('2.0.0', '1.2.9')).not.toThrow();
  });

  it('refuses the same, a lower or a skipped version', () => {
    expect(() => checkVersion('1.2.0', '1.2.0')).toThrow('does not follow');
    expect(() => checkVersion('1.1.9', '1.2.0')).toThrow('does not follow');
    expect(() => checkVersion('1.20.0', '1.2.0')).toThrow('expected 1.2.1, 1.3.0, 2.0.0');
    expect(() => checkVersion('1.3.1', '1.2.0')).toThrow('does not follow');
  });

  it('refuses anything but X.Y.Z', () => {
    for (const version of ['v1.3.0', '1.3', '1.3.0-beta.1', '01.3.0', '1.3.0; rm -rf /', ''])
      expect(() => checkVersion(version, '1.2.0')).toThrow('Expected a version');
  });
});

describe('releaseChangelog', () => {
  it('turns Unreleased into the version and moves the compare links', () => {
    expect(releaseChangelog(changelog, '1.3.0', '1.2.0')).toBe([
      '# Changelog',
      '',
      '## [Unreleased]',
      '',
      '## [1.3.0]',
      '',
      '### Added',
      '',
      '- next',
      '',
      '## [1.2.0]',
      '',
      '- a fix',
      '',
      '[Unreleased]: https://example.com/compare/v1.3.0...HEAD',
      '[1.3.0]: https://example.com/compare/v1.2.0...v1.3.0',
      '[1.2.0]: https://example.com/compare/v1.1.0...v1.2.0',
      '',
    ].join('\n'));
  });

  it('keeps Windows line endings', () => {
    const released = releaseChangelog(changelog.replaceAll('\n', '\r\n'), '1.3.0', '1.2.0');
    expect(released.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('refuses an empty Unreleased section', () => {
    const empty = changelog.replace('### Added\n\n- next\n\n', '');
    expect(() => releaseChangelog(empty, '1.3.0', '1.2.0')).toThrow('empty');
  });

  it('refuses when the Unreleased link does not start at the current version', () => {
    expect(() => releaseChangelog(changelog, '1.3.0', '1.1.0')).toThrow('compare/v1.1.0...HEAD');
  });
});

describe('setPackageVersion', () => {
  it('changes the top-level version only', () => {
    const pkg = [
      '{',
      '  "name": "claude-analytics-dashboard",',
      '  "type": "module",',
      '  "version": "1.2.0",',
      '  "engines": {',
      '    "version": "1.2.0"',
      '  }',
      '}',
    ].join('\n');
    expect(setPackageVersion(pkg, '1.3.0', 'package.json')).toBe(pkg.replace('  "version": "1.2.0"', '  "version": "1.3.0"'));
  });

  it('fails without a top-level version', () => {
    expect(() => setPackageVersion('{\n    "version": "1.2.0"\n}', '1.3.0', 'package.json')).toThrow('found 0');
  });
});

describe('setLockVersion', () => {
  it('changes the top-level and root package versions, not a dependency\'s', () => {
    const lock = [
      '{',
      '  "name": "claude-analytics-dashboard",',
      '  "version": "1.2.0",',
      '  "packages": {',
      '    "": {',
      '      "name": "claude-analytics-dashboard",',
      '      "version": "1.2.0",',
      '    },',
      '    "node_modules/x": {',
      '      "version": "1.2.0",',
      '    }',
      '  }',
      '}',
    ].join('\n');
    const next = setLockVersion(lock, '1.3.0');
    expect(next.match(/"1\.3\.0"/g)).toHaveLength(2);
    expect(next).toContain('"node_modules/x": {\n      "version": "1.2.0"');
  });
});

describe('setWidgetVersion', () => {
  it('changes the widget\'s version and not a dependency\'s', () => {
    const cargoLock = [
      '[[package]]',
      'name = "cca-widget"',
      'version = "1.2.0"',
      '',
      '[[package]]',
      'name = "png"',
      'version = "1.2.0"',
    ].join('\n');
    expect(setWidgetVersion(cargoLock, '1.3.0', 'Cargo.lock')).toBe(cargoLock.replace('"cca-widget"\nversion = "1.2.0"', '"cca-widget"\nversion = "1.3.0"'));
  });

  it('reads Windows line endings, as the widget job checks them out', () => {
    const cargoToml = '[package]\r\nname = "cca-widget"\r\nversion = "1.2.0"\r\n';
    expect(setWidgetVersion(cargoToml, '1.3.0', 'Cargo.toml')).toBe('[package]\r\nname = "cca-widget"\r\nversion = "1.3.0"\r\n');
  });

  it('fails when the widget is not found', () => {
    expect(() => setWidgetVersion('name = "other"\nversion = "1.2.0"', '1.3.0', 'Cargo.toml')).toThrow('found 0');
  });
});

describe('the repository\'s files', () => {
  const read = (path: string): string => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

  it('each have the version lines the release changes', () => {
    const current = (JSON.parse(read('package.json')) as { version: string }).version;
    const [major, minor] = current.split('.').map(Number);
    const next = `${major}.${minor + 1}.0`;
    expect(setPackageVersion(read('package.json'), next, 'package.json')).toContain(`"version": "${next}"`);
    // A dependency may already be at that version: count what the release adds.
    const count = (text: string): number => text.split(`"version": "${next}"`).length - 1;
    expect(count(setLockVersion(read('package-lock.json'), next))).toBe(count(read('package-lock.json')) + 2);
    expect(setWidgetVersion(read('widget/Cargo.toml'), next, 'Cargo.toml')).toContain(`version = "${next}"`);
    expect(setWidgetVersion(read('widget/Cargo.lock'), next, 'Cargo.lock')).toContain(`version = "${next}"`);
  });
});
