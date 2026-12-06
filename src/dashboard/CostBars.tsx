import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDollars, formatPercent } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Patterns';
import { useTip } from '@/dashboard/useTip';

/** A bar split by model family, each part filled with its family's pattern. */
export function ModelBar({ byModel, width = 100 }: { byModel: Record<string, number>; width?: number }) {
  const tip = useTip();
  const parts = familySplit(byModel);
  const description = parts.map(p => `${p.series.label} ${formatDollars(p.cost)}`).join(', ');
  const details = (
    <ul>
      {parts.map(({ cost, series }) => (
        <li key={series.family}>
          <Swatch series={series} />
          {series.label}
          <span>{formatDollars(cost)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <span className="model-bar" role="img" aria-label={description} style={{ width: `${width}%` }} {...tip(details)}>
      {parts.map(({ cost, series }) => (
        <svg aria-hidden="true" key={series.family} style={{ flexGrow: cost }}>
          <rect fill={`url(#${series.pattern})`} height="100%" width="100%" />
        </svg>
      ))}
    </span>
  );
}

/** Rows of label, bar and % of `total`. */
export function ShareBars({ rows, total }: { rows: { cost: number; label: string; title?: string }[]; total: number }) {
  const tip = useTip();
  return (
    <ul className="share-bars">
      {rows.map(row => (
        <li key={row.label} {...tip(`${row.label}: ${formatDollars(row.cost)}${row.title ? ` (${row.title})` : ''}`)}>
          <span>{row.label}</span>
          <span className="share-track"><span className="share-fill" style={{ width: `${percentOf(row.cost, total)}%` }} /></span>
          <strong>{formatPercent(percentOf(row.cost, total))}</strong>
        </li>
      ))}
    </ul>
  );
}
