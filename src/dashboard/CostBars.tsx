import type { Series } from '@/dashboard/models';

import { familySplit } from '@/dashboard/costSplit';
import { formatDollars } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Legend';
import { useTip } from '@/dashboard/useTip';

/**
 * A bar split by model family, each part in its family's color; `byModel` is cost unless `format` writes another figure.
 * Not `focusable` inside a link, which is the one stop there.
 */
export function ModelBar({ byModel, ...props }: BarProps & { byModel: Record<string, number> }) {
  return <SplitBar parts={familySplit(byModel).map(({ cost, series }) => ({ series, value: cost }))} {...props} />;
}

interface BarProps {
  focusable?: boolean;
  width?: number;
  format?: (value: number) => string;
}

/** `ModelBar` for figures already summed by family. */
export function SplitBar({ focusable, format = formatDollars, parts, width = 100 }: BarProps & { parts: readonly { series: Series; value: number }[] }) {
  const tip = useTip();
  const description = parts.map(p => `${p.series.label} ${format(p.value)}`).join(', ');
  const details = (
    <ul>
      {parts.map(({ series, value }) => (
        <li key={series.family}>
          <Swatch series={series} />
          {series.label}
          <span>{format(value)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <span className="model-bar" role="img" aria-label={description} style={{ width: `${width}%` }} {...tip(details, { focusable })}>
      {parts.map(({ series, value }) => (
        <svg aria-hidden="true" key={series.family} style={{ flexGrow: value }}>
          <rect height="100%" style={{ fill: series.color }} width="100%" />
        </svg>
      ))}
    </span>
  );
}
