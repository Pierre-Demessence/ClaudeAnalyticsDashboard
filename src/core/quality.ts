import type { UsageRecord } from './types.ts';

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
