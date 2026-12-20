import { describe, expect, it } from 'vitest';

import { errorKind, hasQualityFields, QUALITY_FORMAT } from './quality.ts';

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
