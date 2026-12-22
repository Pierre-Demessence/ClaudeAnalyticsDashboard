import type { Range } from '@/core/range';

import { dayKey } from '@/core/aggregate';

/**
 * A CSV field, quoted when it holds a separator, a quote or a line break (RFC 4180). A text that a spreadsheet would
 * run as a formula, such as a folder named `=1+1`, is led by an apostrophe.
 */
function csvField(value: number | string): string {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The lines, the head first, as the text of a CSV file. */
export const csvText = (lines: readonly (readonly (number | string)[])[]) => lines.map(line => `${line.map(csvField).join(',')}\r\n`).join('');

/** Hands `text` to the browser to save as a CSV file, named after what it holds and the range's first and last days. */
export function saveCsv(kind: string, range: Range, timeZone: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = `claude-${kind}-${dayKey(range.from, timeZone)}-${dayKey(range.to - 1, timeZone)}.csv`;
  link.href = url;
  link.click();
  // Not at once: some browsers read the address after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
