import type { ReactNode } from 'react';

import type { VerdictKind } from '@/dashboard/verdict';

import { InfoTip } from '@/dashboard/Tip';

interface Props {
  /** A line under the value. */
  foot?: ReactNode;
  /** Explains the figure behind an info icon next to the label; only for a figure whose meaning is not obvious. */
  hint?: ReactNode;
  label: string;
  /** Tints the tile with a verdict's color; its value carries the matching icon. */
  tone?: VerdictKind;
  value: ReactNode;
}

/** A figure on the inner color: a small uppercase label, a large value, an optional line under it. */
export function Tile({ foot, hint, label, tone, value }: Props) {
  return (
    <div className={tone && tone !== 'info' ? `tile tile-${tone}` : 'tile'}>
      <span className="tile-label">
        {label}
        {hint && <InfoTip label={`About ${label.toLowerCase()}`}>{hint}</InfoTip>}
      </span>
      <span className="tile-value">{value}</span>
      {foot && <span className="tile-foot">{foot}</span>}
    </div>
  );
}
