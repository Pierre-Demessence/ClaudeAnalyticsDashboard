/** The families with a price of their own, in the order the what-if lists them. */
export const NAMED_FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'] as const;

export type NamedFamily = typeof NAMED_FAMILIES[number];

export type Family = NamedFamily | 'other';

// Runs per record many times per summary: the markers are built once.
const MARKERS = NAMED_FAMILIES.map(family => [family, `-${family}-`] as const);

export function familyOf(model: string): Family {
  for (const [family, marker] of MARKERS) {
    if (model.includes(marker))
      return family;
  }
  return 'other';
}
