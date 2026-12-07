import type { FamilyActiveLeft } from '@/core/activePace';

import { formatDuration } from '@/dashboard/format';
import { Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { InfoTip } from '@/dashboard/Tip';

/** Active use left if only one model family were used: the answer depends on how fast each one burns the limit, or its own cap when that runs out first. */
export function FamilyHours({ items }: { items: readonly FamilyActiveLeft[] }) {
  if (items.length === 0)
    return null;
  return (
    <div className="family-hours-side">
      <span className="tile-label">If you only use</span>
      {/* Explicit role: `list-style: none` drops list semantics in Safari. */}
      <ul aria-label="Active use left if only one model is used" className="family-hours" role="list">
        {items.map((item) => {
          const series = SERIES.find(s => s.family === item.family)!;
          return (
            <li key={item.family}>
              <Swatch series={series} />
              <span>{series.label}</span>
              {item.lasts
                ? <span className="family-lasts">lasts</span>
                : <strong>{`${item.lowConfidence ? '≈ ' : ''}${formatDuration(item.ms)}`}</strong>}
              {item.lowConfidence && (
                <InfoTip label={`About the ${series.label} estimate`}>
                  {`Estimated from your overall pace: too little time on ${series.label} to measure its own.`}
                </InfoTip>
              )}
            </li>
          );
        })}
      </ul>
      {items.filter(item => item.cap).map((item) => {
        const { label } = SERIES.find(s => s.family === item.family)!;
        return <p className="family-cap" key={item.family}>{`${label} hits its own cap before the weekly limit.`}</p>;
      })}
    </div>
  );
}
