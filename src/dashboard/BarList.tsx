import type { ReactNode } from 'react';

import type { BarRow } from '@/dashboard/insightsData';

import { formatUsdAmount } from '@/dashboard/format';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';

interface Props<Row extends BarRow> {
  className?: string;
  rows: readonly Row[];
  /** A column after the amount. */
  after?: (row: Row) => string;
  /** A column between the name and the bar. */
  detail?: (row: Row) => string;
  /** How an amount is written: dollars unless another is given. */
  format?: (value: number) => string;
  /** A row's tooltip, for what the list leaves out. */
  readout?: (row: Row) => ReactNode;
}

/** Rows of a name, a bar against the longest one and an amount. */
export function BarList<Row extends BarRow>({ after, className, detail, format = formatUsdAmount, readout, rows }: Props<Row>) {
  const tip = useTip();
  return (
    <ul className={['insight-bars', detail && 'with-detail', className].filter(Boolean).join(' ')}>
      {rows.map(row => (
        <li key={row.id} {...readout ? tip(readout(row)) : {}}>
          <span className="insight-bar-label" {...tip(row.label, { focusable: false, whenClipped: true })}>{row.label}</span>
          {detail && <span className="insight-bar-detail">{detail(row)}</span>}
          <span aria-hidden="true" className="insight-track">
            {row.value > 0 && <span className={row.muted ? 'insight-fill muted' : 'insight-fill'} style={{ width: `${row.share * 100}%` }} />}
          </span>
          <strong>{format(row.value)}</strong>
          {after && <span className="insight-bar-after">{after(row)}</span>}
        </li>
      ))}
    </ul>
  );
}
