import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Legend';
import { useTip } from '@/dashboard/useTip';

/**
 * A bar split by model family, each part in its family's color; `byModel` is cost unless `format` writes another figure.
 * Not `focusable` inside a link, which is the one stop there.
 */
export function ModelBar({ byModel, focusable, format = formatDollars, width = 100 }: { byModel: Record<string, number>; focusable?: boolean; format?: (value: number) => string; width?: number }) {
  const tip = useTip();
  const parts = familySplit(byModel);
  const description = parts.map(p => `${p.series.label} ${format(p.cost)}`).join(', ');
  const details = (
    <ul>
      {parts.map(({ cost, series }) => (
        <li key={series.family}>
          <Swatch series={series} />
          {series.label}
          <span>{format(cost)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <span className="model-bar" role="img" aria-label={description} style={{ width: `${width}%` }} {...tip(details, { focusable })}>
      {parts.map(({ cost, series }) => (
        <svg aria-hidden="true" key={series.family} style={{ flexGrow: cost }}>
          <rect height="100%" style={{ fill: series.color }} width="100%" />
        </svg>
      ))}
    </span>
  );
}

/** Rows of label, bar and % of `total`. */
export function ShareBars({ rows, total }: { rows: { cost: number; label: string }[]; total: number }) {
  const tip = useTip();
  return (
    <ul className="share-bars">
      {rows.map(row => (
        <li key={row.label} {...tip(`${row.label}: ${formatDollars(row.cost)}`)}>
          <span>{row.label}</span>
          <span className="share-track"><span className="share-fill" style={{ width: `${percentOf(row.cost, total)}%` }} /></span>
          <strong>{formatPercent(percentOf(row.cost, total))}</strong>
        </li>
      ))}
    </ul>
  );
}
