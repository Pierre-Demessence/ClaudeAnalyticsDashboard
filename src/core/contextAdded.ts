import type { ToolContext } from './types.ts';

/**
 * Characters of tool results per token: the median of a result's length against the
 * growth of the next prompt, over results of 2,000 characters or more. The real
 * tokenizer is not available offline. Claude Opus 4.7 and later use a tokenizer that
 * gives about 30% more tokens for the same text: the new figure comes from Opus and
 * Sonnet 5.5 main threads (2.35 to 2.41, about 17,000 results), the old one from
 * Haiku 4.5 subagents (2.98, about 400 results), the only older model in the data.
 */
export const NEW_CHARS_PER_TOKEN = 2.4;
export const OLD_CHARS_PER_TOKEN = 3;
/** A screenshot is about this many tokens; its dimensions are not read, so one figure serves all. */
export const IMAGE_TOKENS = 1600;

// `claude-<family>-<major>[-<minor>]…` or `claude-<major>-<minor>-<family>…`, after any
// provider prefix (`us.anthropic.`); a minor of more than two digits is a date
// (`claude-opus-4-20250514`).
const VERSION = /claude-(?:[a-z]+-)?(\d+)(?:-(\d{1,2})(?!\d))?/;

// Runs per tool of each record many times per summary: one lookup per model.
const byModel = new Map<string, number>();

export function charsPerToken(model: string): number {
  let rate = byModel.get(model);
  if (rate === undefined) {
    const match = VERSION.exec(model);
    const major = Number(match?.[1] ?? Infinity);
    const minor = Number(match?.[2] ?? 0);
    rate = major > 4 || (major === 4 && minor >= 7) ? NEW_CHARS_PER_TOKEN : OLD_CHARS_PER_TOKEN;
    byModel.set(model, rate);
  }
  return rate;
}

/** Estimated tokens a tool's results added to a model's context, unrounded so that sums stay exact. */
export function contextTokens(size: Pick<ToolContext, 'chars' | 'images'>, model: string): number {
  return size.chars / charsPerToken(model) + size.images * IMAGE_TOKENS;
}
