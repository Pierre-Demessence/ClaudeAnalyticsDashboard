import { describe, expect, it } from 'vitest';

import { commandKind, eachToolOutcome, errorKind, hasQualityFields, QUALITY_FORMAT } from './quality.ts';

describe('hasQualityFields', () => {
  it('is true from the quality format on', () => {
    expect(QUALITY_FORMAT).toBe(11);
    expect(hasQualityFields({ format: 11 })).toBe(true);
    expect(hasQualityFields({ format: 12 })).toBe(true);
  });

  it('is false for an earlier format and for a call read before the format was kept', () => {
    expect(hasQualityFields({ format: 10 })).toBe(false);
    expect(hasQualityFields({ format: 0 })).toBe(false);
    expect(hasQualityFields({})).toBe(false);
  });
});

describe('eachToolOutcome', () => {
  const sizes = (results: number) => ({ chars: 10, images: 0, results });
  const outcomes = (record: Parameters<typeof eachToolOutcome>[0]) => {
    const seen: Parameters<Parameters<typeof eachToolOutcome>[1]>[] = [];
    eachToolOutcome(record, (...outcome) => seen.push(outcome));
    return seen;
  };

  it('gives each tool with a result its results and its failed ones, blocked and refused calls included', () => {
    const seen = outcomes({ context: { Bash: sizes(4), Read: sizes(1) }, errors: { Bash: { blocked: 1, failed: 1, rejected: 1 } }, format: QUALITY_FORMAT });
    expect(seen).toHaveLength(2);
    expect(seen).toEqual(expect.arrayContaining([
      ['Bash', 4, 3, { blocked: 1, failed: 1, rejected: 1 }],
      ['Read', 1, 0, undefined],
    ]));
  });

  it('gives nothing for a call without a result yet', () => {
    expect(outcomes({ format: QUALITY_FORMAT })).toEqual([]);
  });

  it('gives nothing for a call read before failures were kept, whose results say nothing of failing', () => {
    expect(outcomes({ context: { Bash: sizes(2) } })).toEqual([]);
    expect(outcomes({ context: { Bash: sizes(2) }, format: QUALITY_FORMAT - 1 })).toEqual([]);
  });
});

describe('errorKind', () => {
  it.each([
    ['rejected', 'The user doesn\'t want to proceed with this tool use. The tool use was rejected.'],
    ['rejected', 'The tool use was rejected (eg. if it was a file edit, the new_string was NOT written).'],
    ['blocked', 'Permission to use Bash with command git add -A has been denied.'],
    ['blocked', 'Tool call denied by the auto-mode classifier'],
    ['blocked', 'PreToolUse:Bash hook error: [node guard.js]: no'],
    ['blocked', 'Blocked: this command writes outside the project'],
    ['blocked', 'Access denied for this path'],
    ['blocked', 'This file is isolated in the worktree you are in'],
    ['blocked', 'You haven\'t granted this permission yet'],
    ['blocked', 'The classifier gave no verdict for this call'],
    ['failed', 'Exit code 1\nerror: build failed'],
    ['failed', '<tool_use_error>Exit code 128</tool_use_error>'],
    ['invalid', 'InputValidationError: Read failed due to the following issue'],
    ['invalid', 'Invalid arguments for this tool'],
    ['invalid', 'Invalid input: expected string'],
    ['invalid', 'No such tool available: Foo'],
    ['invalid', 'File has not been read yet. Read it first before writing to it.'],
    ['invalid', 'File has been modified since read, either by the user or by a linter.'],
    ['invalid', 'No changes to make: old_string and new_string are exactly the same.'],
    ['invalid', 'String to replace not found in file.'],
    ['invalid', 'Found 3 matches of the string to replace, but replace_all is false.'],
    ['invalid', 'The input does not match required schema'],
    ['invalid', 'Missing required parameter: file_path'],
    ['invalid', '### Error\nError: strict mode violation: locator resolved to 2 elements'],
    ['missing', 'File does not exist. Note: your current working directory is X.'],
    ['missing', 'ls: cannot access x: No such file or directory'],
    ['missing', 'ENOENT: no such file or directory, open \'x\''],
    ['missing', 'Command not found: foo'],
    ['missing', 'I cannot find that page'],
    ['missing', 'The term \'foo\' is not recognized as a name of a cmdlet'],
    ['missing', 'net::ERR_CONNECTION_REFUSED at http://localhost:1'],
    ['missing', 'Playwright is not installed'],
    ['timeout', 'Command timed out after 120000ms'],
    ['timeout', 'TimeoutError: Timeout 30000ms exceeded.'],
    ['other', 'TypeError: Cannot read properties of null'],
    ['other', ''],
  ] as const)('reads %s from "%s"', (kind, text) => {
    expect(errorKind(text)).toBe(kind);
  });

  it('strips the wrappers before reading the text', () => {
    expect(errorKind('<tool_use_error>Blocked: no</tool_use_error>')).toBe('blocked');
    expect(errorKind('### Error\nError: Exit code 2')).toBe('failed');
    expect(errorKind('Error: Blocked: no')).toBe('blocked');
  });

  it('reads only the first 300 characters', () => {
    expect(errorKind(`${'x'.repeat(300)} does not exist`)).toBe('other');
    expect(errorKind(`${'x'.repeat(280)} does not exist`)).toBe('missing');
  });

  it('takes the first kind of the table when several match', () => {
    expect(errorKind('The user doesn\'t want to proceed: access denied')).toBe('rejected');
    expect(errorKind('Exit code 1\nbash: x: Permission denied')).toBe('blocked');
    expect(errorKind('Exit code 1\nfile not found')).toBe('failed');
    expect(errorKind('String to replace not found in file.')).toBe('invalid');
    expect(errorKind('Navigation timeout: page not found')).toBe('missing');
  });

  it('lets the line\'s own refusal record decide before the text', () => {
    expect(errorKind('Exit code 1', { decision: { decision: 'reject', source: 'user_reject' } })).toBe('rejected');
    expect(errorKind('anything', { decision: { decision: 'reject', source: 'config' } })).toBe('blocked');
    expect(errorKind('anything', { decision: { decision: 'reject' } })).toBe('blocked');
    expect(errorKind('Exit code 1', { denial: 'permission-rule' })).toBe('blocked');
    expect(errorKind('Exit code 1', { decision: { decision: 'allow' } })).toBe('failed');
    expect(errorKind('Exit code 1', { decision: null })).toBe('failed');
  });
});

describe('commandKind', () => {
  it.each([
    ['git', 'git status'],
    ['git', 'gh pr view 12'],
    ['git', 'cd s:/Dev/Web/App && git log --oneline | head -5'],
    ['git', '"C:\\Program Files\\Git\\cmd\\git.exe" status'],
    ['test', 'pnpm exec vitest run src/core'],
    ['test', 'npm test'],
    ['test', 'npm run test:coverage -- --silent'],
    ['test', 'pnpm -r test'],
    ['test', 'npm --prefix widget test'],
    ['test', 'pnpm --filter app run test:unit'],
    ['test', 'cargo test --release'],
    ['test', 'go test ./...'],
    ['test', './node_modules/.bin/vitest run'],
    ['check', 'npm run lint'],
    ['check', 'eslint --fix src'],
    ['check', 'Set-Location S:\\Dev\\App; npm run typecheck'],
    ['check', 'cargo clippy --all-targets'],
    ['check', 'pnpm exec prettier --check .'],
    ['build', 'npm run build'],
    ['build', 'cargo build'],
    ['build', 'vite build'],
    ['build', 'mise exec node@24 -- make all'],
    ['install', 'npm install --save-dev vitest'],
    ['install', 'pnpm add react'],
    ['install', 'cargo add serde'],
    ['install', 'winget install Git.Git'],
    ['web', 'curl -s https://example.com | jq .'],
    ['web', '$r = Invoke-RestMethod https://example.com/api; $r.items'],
    ['system', 'docker compose ps'],
    ['system', 'Get-NetTCPConnection -LocalPort 4747'],
    ['system', 'Start-Sleep -Seconds 3; Get-Process node'],
    ['system', 'timeout 30 sleep 5'],
    ['read', 'ls -la src'],
    ['read', 'grep -rn "TODO" src | head -20'],
    ['read', 'cat package.json'],
    ['read', 'Get-Content a.txt | Select-String foo'],
    ['read', 'sed -n \'1,40p\' file.ts'],
    ['read', 'echo done > /dev/null; ls'],
    ['read', 'cd s:/x\nPOSIXLY=1 find . -name "*.ts"'],
    ['read', '# don\'t panic\nls'],
    ['edit', 'mkdir -p out/dist'],
    ['edit', 'rm -rf node_modules'],
    ['edit', 'sed -i \'s/a/b/\' file.ts'],
    ['edit', 'cat <<\'EOF\' > notes.md\nhello\nEOF'],
    ['edit', 'echo "x" >> log.txt'],
    ['edit', 'New-Item -ItemType Directory out'],
    ['edit', '$x = 5; Set-Content b.txt $x'],
    ['run', 'node scripts/collect.ts'],
    ['run', 'FOO=1 BAR="a b" python script.py'],
    ['run', 'for f in *.ts; do node "$f"; done'],
    ['run', '(cd app && npm start)'],
    ['run', 'npm run dev'],
    ['run', 'nohup sudo bash ./deploy.sh &'],
    ['run', '& .\\build.ps1 -Fast'],
    ['run', '$env:CCA_DATA_DIR = \'C:\\tmp\\data\'; $ErrorActionPreference = \'Stop\'; pwsh -File x.ps1'],
    ['run', 'C:\\tools\\ffmpeg.exe -i a.mp4 b.mp3'],
    ['run', 'try { node a.js } catch { Write-Host failed }'],
    ['other', 'cd s:/x'],
    ['other', 'echo "a && b"'],
    ['other', 'Write-Host "hello"'],
    ['other', ''],
    ['other', '# only a comment'],
    ['other', 'npm run collect'],
    ['other', 'volta run node a.js'],
  ] as const)('reads %s from %j', (kind, command) => {
    expect(commandKind(command)).toBe(kind);
  });

  it('skips the wrappers, assignments and set-up parts before the command that does something', () => {
    expect(commandKind('time sudo env FOO=1 git push')).toBe('git');
    expect(commandKind('export A=1 && set -e && source .env && cargo test')).toBe('test');
    expect(commandKind('pushd x; popd; Remove-Item y')).toBe('edit');
    expect(commandKind('$n = 5; (Get-ChildItem).Count')).toBe('read');
  });

  it('splits on separators outside quotes only', () => {
    expect(commandKind('git commit -m "fix a; b && c | d"')).toBe('git');
    expect(commandKind('echo "x" ; echo \'y\' ; rm z')).toBe('edit');
  });

  it('counts a redirect only when it writes a file', () => {
    expect(commandKind('echo hi 2>&1; ls')).toBe('read');
    expect(commandKind('echo hi > out.txt')).toBe('edit');
    expect(commandKind('cat a 2>/dev/null')).toBe('read');
    expect(commandKind('cat a > b')).toBe('edit');
    expect(commandKind('printf x > c')).toBe('edit');
  });
});
