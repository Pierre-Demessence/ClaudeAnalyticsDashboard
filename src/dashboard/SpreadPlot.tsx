import type { Spread } from '@/core/spread';

import { shareText } from '@/dashboard/conversationsData';
import '@/dashboard/spread.css';

interface Props {
  /** Per band, its share (0–1) of the items and of what they add up to. */
  bands: Spread['bands'];
  labels: readonly string[];
  /** What each of a band's two bars is a share of: the items, then what they add up to. */
  of: readonly [string, string];
  /** The height of the highest bar, in px. */
  height?: number;
  /** A share as written over its bar, nothing for none. */
  write?: (share: number) => string;
  /** A band in words, for a screen reader. */
  spoken: (band: Spread['bands'][number], i: number) => string;
}

/** How a set spreads over size bands: in each, the share of the items beside the share of what they add up to. */
export function SpreadPlot({ bands, height = 96, labels, of: [items, sum], spoken, write = shareText }: Props) {
  // Every bar shares one scale.
  const most = Math.max(...bands.flatMap(band => [band.count, band.sum]));
  const bar = (share: number, kind: string) => (
    <span aria-hidden="true" className={`spread-bar ${kind}`}>
      <span>{write(share)}</span>
      <span className="spread-fill" style={{ height: share > 0 ? Math.max(2, share / most * height) : 0 }} />
    </span>
  );
  return (
    <div className="spread-body">
      <ul className="spread-plot">
        {bands.map((band, i) => (
          <li className="spread-band" key={labels[i]}>
            {bar(band.count, 'count')}
            {bar(band.sum, 'sum')}
            <span className="visually-hidden">{spoken(band, i)}</span>
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="spread-axis">
        {labels.map(label => <span key={label}>{label}</span>)}
      </div>
      <ul aria-hidden="true" className="legend">
        <li>
          <span className="spread-key count" />
          {`% of ${items}`}
        </li>
        <li>
          <span className="spread-key sum" />
          {`% of ${sum}`}
        </li>
      </ul>
    </div>
  );
}
