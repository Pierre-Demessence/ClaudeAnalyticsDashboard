import type { ReactNode } from 'react';

import type { VerdictKind } from '@/dashboard/verdict';

interface Props {
  /** A line under the value. */
  foot?: ReactNode;
  label: string;
  /** Tints the tile with a verdict's color; its value carries the matching icon. */
  tone?: VerdictKind;
  value: ReactNode;
}

/** A figure on the inner color: a small uppercase label, a large value, an optional line under it. */
export function Tile({ foot, label, tone, value }: Props) {
  return (
    <div className={tone && tone !== 'info' ? `tile tile-${tone}` : 'tile'}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {foot && <span className="tile-foot">{foot}</span>}
    </div>
  );
}
