import type { ModelCap } from '@/core/types';

import { formatLimitPercent, formatReadingPercent } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';

/** The series of the model a cap names: its display name is the series' label ("Fable"); an unknown model takes "Other". */
function seriesOf(model: string) {
  return SERIES.find(s => s.label.toLowerCase() === model.toLowerCase()) ?? SERIES.find(s => s.family === 'other')!;
}

/** One row under the weekly meter for each model with a weekly cap: its name, how much of the cap is used, and how big the cap is. */
export function ModelCapRows({ caps }: { caps: readonly ModelCap[] }) {
  return (
    <div className="model-caps">
      {caps.map((cap) => {
        const series = seriesOf(cap.model);
        const name = `${cap.model} cap`;
        return (
          <div className="model-cap" key={cap.model}>
            <span className="model-cap-name">
              <Swatch series={series} />
              {name}
            </span>
            <span aria-label={`${name} ${formatLimitPercent(cap.percent)} used`} className="model-cap-track" role="img">
              <span className="model-cap-fill" style={{ background: series.color, width: `${Math.min(Math.max(cap.percent, 0), 100)}%` }} />
            </span>
            <strong className="model-cap-percent">{formatLimitPercent(cap.percent)}</strong>
            {cap.allowance !== undefined && (
              <span className="model-cap-note">{`${cap.model} can use up to ${formatReadingPercent(cap.allowance)} of your week`}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
