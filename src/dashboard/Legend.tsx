import type { ReactNode } from 'react';

import type { Series } from '@/dashboard/models';

export function Swatch({ series }: { series: Series }) {
  return (
    <svg aria-hidden="true" className="swatch" height="14" viewBox="0 0 14 14" width="14">
      <rect height="14" rx="3" style={{ fill: series.color }} width="14" />
    </svg>
  );
}

/** The series' swatches and names; `children` are further `<li>` entries. */
export function Legend({ children, series }: { children?: ReactNode; series: readonly Series[] }) {
  return (
    <ul className="legend">
      {series.map(s => (
        <li key={s.family}>
          <Swatch series={s} />
          {s.label}
        </li>
      ))}
      {children}
    </ul>
  );
}
