import type { Family } from '@/core/family';
import type { ModelRatio } from '@/core/modelRatio';

import { isUniform } from '@/dashboard/costsData';
import { SERIES } from '@/dashboard/models';
import { Swatch } from '@/dashboard/Patterns';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';

const seriesOf = (family: Family) => SERIES.find(s => s.family === family)!;

const hours = (value: number) => value.toFixed(1);
/** A factor such as 2.0 or 0.85: two decimals below 1, where one would hide most of the change. */
const factor = (value: number) => `× ${value.toFixed(value < 1 ? 2 : 1)}`;

function FamilyName({ family }: { family: Family }) {
  const series = seriesOf(family);
  return (
    <span className="ratio-family">
      <Swatch series={series} />
      <span>{series.label}</span>
    </span>
  );
}

/** Every measured pair: the hours, their range, and why: price per token times tokens per active hour. */
export function ModelRatiosCard({ ratios }: { ratios: readonly ModelRatio[] }) {
  // A column reading alike on every row tells nothing apart.
  const showDays = !isUniform(ratios.map(r => String(r.days)));
  return (
    <section className="card">
      <div className="card-head">
        <h2>Model ratios</h2>
        <span className="card-subtitle">last 4 weeks, active use</span>
        <InfoTip label="About model ratios">
          {'In your usage, an hour on a heavier model uses as much of the limit as a longer time on a lighter one. You may give the heavier model harder work, so this is how each drains your limit the way you use it, not what the same job costs on each.\nHours = price per token × tokens per hour. The range is the 10th to 90th percentile over resampled days.'}
        </InfoTip>
      </div>
      {ratios.length === 0
        ? <p className="note">Needs two models with at least 2 hours of active use each, on at least 2 days.</p>
        : (
            <TableScroll>
              <table className="table ratio-table">
                <thead>
                  <tr>
                    <th scope="col">1 h of</th>
                    <th scope="col">Equals the same limit on</th>
                    <th scope="col">Hours</th>
                    <th scope="col">Price per token</th>
                    <th scope="col">Tokens per hour</th>
                    {showDays && <th scope="col">Days</th>}
                  </tr>
                </thead>
                <tbody>
                  {ratios.map(r => (
                    <tr key={`${r.from}-${r.to}`}>
                      <td><FamilyName family={r.from} /></td>
                      <td><FamilyName family={r.to} /></td>
                      <td>
                        <strong>{`${r.lowConfidence ? '≈ ' : ''}${hours(r.hours)} h`}</strong>
                        <span className="visually-hidden"> range </span>
                        <span className="secondary">{` ${hours(r.low)}–${hours(r.high)}`}</span>
                        {r.lowConfidence && (
                          <InfoTip label="About this rough ratio">
                            The two models were used on few of the same days, so every day is compared and the work each one did differs more.
                          </InfoTip>
                        )}
                      </td>
                      <td>{factor(r.price)}</td>
                      <td>{factor(r.volume)}</td>
                      {showDays && <td className="secondary">{r.days}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
    </section>
  );
}
