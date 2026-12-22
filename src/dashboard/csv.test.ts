import { describe, expect, it } from 'vitest';

import { csvText } from '@/dashboard/csv';

describe('csvText', () => {
  it('quotes a field holding a separator, a quote or a line break', () => {
    expect(csvText([['name', 'cost'], ['a,b', 1], ['say "x"', 2], ['two\nlines', 3]])).toBe('name,cost\r\n"a,b",1\r\n"say ""x""",2\r\n"two\nlines",3\r\n');
  });

  it('leads a text a spreadsheet would run as a formula with an apostrophe, never a number', () => {
    expect(csvText([['=1+1', '+a', '-b', '@c', -3]])).toBe('\'=1+1,\'+a,\'-b,\'@c,-3\r\n');
  });
});
