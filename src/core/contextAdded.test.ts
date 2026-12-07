import { describe, expect, it } from 'vitest';

import { charsPerToken, contextTokens, IMAGE_TOKENS, NEW_CHARS_PER_TOKEN, OLD_CHARS_PER_TOKEN } from './contextAdded.ts';

describe('charsPerToken', () => {
  it('uses the newer tokenizer from Claude Opus 4.7 on', () => {
    for (const model of ['claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-4-10', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'])
      expect(charsPerToken(model), model).toBe(NEW_CHARS_PER_TOKEN);
  });

  it('uses the older tokenizer before it, a date suffix not read as a minor version', () => {
    for (const model of ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-opus-4-6', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0', 'claude-opus-4-20250514', 'claude-opus-4-1-20250805', 'claude-3-5-sonnet-20241022', 'claude-3-7-sonnet-20250219'])
      expect(charsPerToken(model), model).toBe(OLD_CHARS_PER_TOKEN);
  });

  it('takes a model it cannot read for a current one', () => {
    expect(charsPerToken('<synthetic>')).toBe(NEW_CHARS_PER_TOKEN);
  });
});

describe('contextTokens', () => {
  it('divides text by the model\'s tokenizer and adds a fixed size per screenshot', () => {
    expect(contextTokens({ chars: 2400, images: 0 }, 'claude-opus-5-5')).toBeCloseTo(2400 / NEW_CHARS_PER_TOKEN);
    expect(contextTokens({ chars: 3000, images: 2 }, 'claude-haiku-4-5-20251001')).toBeCloseTo(3000 / OLD_CHARS_PER_TOKEN + 2 * IMAGE_TOKENS);
  });
});
