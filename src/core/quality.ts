import type { ErrorKind, UsageRecord } from './types.ts';

/**
 * The first scan format that stamps the quality fields (the turn a call belongs to, its
 * failed tool calls, interruptions, lines changed and shell command kinds).
 */
export const QUALITY_FORMAT = 11;

/**
 * Whether a call was read with the quality fields. An absent count reads 0 and unknown
 * alike, so only the scan format tells a call with none from one read before they existed.
 */
export function hasQualityFields(record: Pick<UsageRecord, 'format'>): boolean {
  return (record.format ?? 0) >= QUALITY_FORMAT;
}

/** How a failed result's text is read: only its start, which holds the error. */
const ERROR_TEXT_LENGTH = 300;
/** The wrappers some tools put before the error. */
const ERROR_PREFIX = /^(?:\s*(?:<tool_use_error>|### Error|Error:))+\s*/i;

/** The kinds a text can match, in precedence order; `other` is what none matches. */
const TEXT_KINDS: ReadonlyArray<readonly [Exclude<ErrorKind, 'other'>, RegExp]> = [
  ['rejected', /doesn't want to proceed|tool use was rejected/i],
  ['blocked', /permission.*denied|denied by|hook error|^Blocked:|access denied|isolated in the worktree|haven't granted|classifier gave no verdict/i],
  ['failed', /^Exit code \d+/i],
  ['invalid', /InputValidationError|Invalid (?:arguments|input)|No such tool|has not been read yet|modified since read|No changes to make|String to replace not found|Found \d+ matches|does not match required schema|Missing required parameter|strict mode violation/i],
  ['missing', /does not exist|No such file|ENOENT|not found|cannot find|not recognized|ERR_CONNECTION_REFUSED|is not installed/i],
  ['timeout', /timed out|timeout/i],
];

/** What Claude Code wrote beside a refused tool call. */
export interface ErrorHints {
  /** The `permissionDecision` of the result's line. */
  decision?: { decision?: string; source?: string } | null;
  /** The `toolDenialKind` of the result's line. */
  denial?: string;
}

/**
 * The kind of a failed tool result. The line's own record of a refusal comes first (a rejected
 * decision: the user's own `rejected`, any other source `blocked`; a denial kind: `blocked`), else
 * the start of the result text decides. The text is read here and never kept.
 */
export function errorKind(text: string, hints: ErrorHints = {}): ErrorKind {
  if (hints.decision?.decision === 'reject')
    return hints.decision.source === 'user_reject' ? 'rejected' : 'blocked';
  if (hints.denial)
    return 'blocked';
  const start = text.slice(0, ERROR_TEXT_LENGTH).replace(ERROR_PREFIX, '');
  return TEXT_KINDS.find(([, pattern]) => pattern.test(start))?.[0] ?? 'other';
}
