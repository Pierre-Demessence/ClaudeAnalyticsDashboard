// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Agents load AGENTS.md whole on every request, and the Claude Code docs give about
// 200 lines as the size they follow reliably. Details go in `docs/technical/`.
const MAX_LINES = 200;

describe('the agents file', () => {
  it(`stays within ${MAX_LINES} lines`, () => {
    const text = readFileSync(join(import.meta.dirname, '..', 'AGENTS.md'), 'utf8');
    expect(text.trimEnd().split(/\r?\n/).length).toBeLessThanOrEqual(MAX_LINES);
  });
});
