/** A time during which Anthropic counts usage at `1 / multiplier` toward the limits. */
export interface Offer {
  /** Epoch ms. */
  from: number;
  /** 2 for "2× usage": a dollar spent takes half its usual % of the limits. */
  multiplier: number;
  /** Epoch ms, excluded. */
  to: number;
}

/**
 * Every offer so far, oldest first, never overlapping. The one place to edit when one is announced or ends early. A
 * past offer stays: the calibration, the week history and the plan comparison still read its weeks.
 */
export const OFFERS: readonly Offer[] = [
  // https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion: 21 Dec 2026, 11:00 PT to 3 Jan 2027, 16:00 PT.
  { from: Date.parse('2026-12-21T19:00:00Z'), multiplier: 2, to: Date.parse('2027-01-04T00:00:00Z') },
];

export type CostBetween = (from: number, to: number) => number;

/** The offer running at `ms`. */
export function offerAt(ms: number, offers: readonly Offer[] = OFFERS): Offer | undefined {
  return offers.find(offer => offer.from <= ms && ms < offer.to);
}

/** What a dollar spent at `ms` weighs on the limits: 1, or `1 / multiplier` during an offer. */
export function limitWeight(ms: number, offers: readonly Offer[] = OFFERS): number {
  return 1 / (offerAt(ms, offers)?.multiplier ?? 1);
}

/** The offers that share time with `from`–`to`, each cut to it. */
function overlaps(from: number, to: number, offers: readonly Offer[]): Offer[] {
  return offers
    .filter(offer => offer.from < to && offer.to > from)
    .map(offer => ({ ...offer, from: Math.max(offer.from, from), to: Math.min(offer.to, to) }));
}

/** The offer that shares time with `from`–`to`; the first one when several do. */
export const offerWithin = (from: number, to: number, offers: readonly Offer[] = OFFERS): Offer | undefined => offers.find(offer => offer.from < to && offer.to > from);

/**
 * `costBetween` in limit dollars: what the usage weighed on the limits, in dollars at the normal rate. The % per
 * dollar (`k`) always means the normal rate, so it multiplies these for past usage. A forecast keeps plain paces and
 * weighs the hours instead (`limitMs`).
 */
export function limitCost(costBetween: CostBetween, offers: readonly Offer[] = OFFERS): CostBetween {
  return (from, to) => overlaps(from, to, offers).reduce(
    (cost, offer) => cost - costBetween(offer.from, offer.to) * (1 - 1 / offer.multiplier),
    costBetween(from, to),
  );
}

/** The ms of `from`–`to` as the limits see them: time in an offer counts `1 / multiplier`. */
export function limitMs(from: number, to: number, offers: readonly Offer[] = OFFERS): number {
  return overlaps(from, to, offers).reduce((ms, offer) => ms - (offer.to - offer.from) * (1 - 1 / offer.multiplier), to - from);
}

/** The ms of the clock that `ms` limit milliseconds take from `from` on: the inverse of `limitMs`. */
export function clockMs(from: number, ms: number, offers: readonly Offer[] = OFFERS): number {
  let at = from;
  let left = ms;
  // Added to `ms` rather than walked to, so a time outside every offer comes back exactly as it is.
  let extra = 0;
  for (const offer of overlaps(from, Infinity, offers)) {
    left -= offer.from - at;
    if (left <= 0)
      break;
    const inside = Math.min(left, (offer.to - offer.from) / offer.multiplier);
    extra += inside * (offer.multiplier - 1);
    left -= inside;
    at = offer.to;
  }
  return ms + extra;
}

/** The instant by which `ms` limit milliseconds have passed since `from`. */
export const afterLimitMs = (from: number, ms: number, offers: readonly Offer[] = OFFERS): number => from + clockMs(from, ms, offers);
