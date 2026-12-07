import { Fragment } from 'react';

import type { Family } from '@/core/family';
import type { ModelRatio } from '@/core/modelRatio';

import { Swatch } from '@/dashboard/Legend';
import { SERIES } from '@/dashboard/models';
import { TableScroll } from '@/dashboard/TableScroll';
import { InfoTip } from '@/dashboard/Tip';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/calibration.css';

const seriesOf = (family: Family) => SERIES.find(s => s.family === family)!;

const hours = (value: number) => value.toFixed(1);
/** A factor such as 2.0 or 0.85: two decimals below 1, where one would hide most of the change. */
const factor = (value: number) => `× ${value.toFixed(value < 1 ? 2 : 1)}`;

/** The same pair read the other way round: one hour of `to` in hours of `from`. */
function inverted(r: ModelRatio): ModelRatio {
  return { ...r, from: r.to, high: 1 / r.low, hours: 1 / r.hours, low: 1 / r.high, price: 1 / r.price, to: r.from, volume: 1 / r.volume };
}

/**
 * Families heaviest first, by how many hours of the others an hour of each is worth,
 * so every pair sits above the staircase. A pair the core flipped (lighter overall,
 * heavier on the days compared) is read the other way round and shows under 1 h.
 */
function ratioGrid(ratios: readonly ModelRatio[]) {
  const weight = new Map<Family, number>();
  for (const r of ratios) {
    weight.set(r.from, (weight.get(r.from) ?? 0) + Math.log(r.hours));
    weight.set(r.to, (weight.get(r.to) ?? 0) - Math.log(r.hours));
  }
  const order = [...weight.keys()].sort((a, b) => weight.get(b)! - weight.get(a)!);
  const rank = (family: Family) => order.indexOf(family);
  const cells = new Map<string, ModelRatio>();
  for (const r of ratios) {
    const cell = rank(r.from) < rank(r.to) ? r : inverted(r);
    cells.set(`${cell.from}-${cell.to}`, cell);
  }
  const has = (from: Family, to: Family) => cells.has(`${from}-${to}`);
  return {
    columns: order.filter(to => order.some(from => has(from, to))),
    rows: order.filter(from => order.some(to => has(from, to))),
    cell: (from: Family, to: Family) => cells.get(`${from}-${to}`),
  };
}

function FamilyName({ family }: { family: Family }) {
  const series = seriesOf(family);
  return (
    <span className="ratio-family">
      <Swatch series={series} />
      <span>{series.label}</span>
    </span>
  );
}

/** A pair's three cells: the hours with their range, then the two factors they are the product of. */
function RatioCells({ ratio }: { ratio: ModelRatio }) {
  const tip = useTip();
  const readout = (
    <>
      <strong>{`${seriesOf(ratio.from).label} vs ${seriesOf(ratio.to).label}`}</strong>
      {`\n${ratio.days} days measured`}
      {ratio.lowConfidence && '\nRough: the two models share few days of use.'}
    </>
  );
  return (
    <>
      <td className="ratio-start" {...tip(readout)}>
        <span>
          <strong>{`${ratio.lowConfidence ? '≈ ' : ''}${hours(ratio.hours)} h`}</strong>
          <span className="visually-hidden"> range </span>
          <span className="ratio-range secondary">{`${hours(ratio.low)}–${hours(ratio.high)}`}</span>
        </span>
      </td>
      <td className="ratio-factor secondary">{factor(ratio.price)}</td>
      <td className="ratio-factor secondary">{factor(ratio.volume)}</td>
    </>
  );
}

function EmptyCells() {
  return (
    <>
      <td className="ratio-start" />
      <td />
      <td />
    </>
  );
}

/** Every measured pair once, heavier model as the row: the hours and their range, split into price and tokens per hour. */
export function ModelRatiosCard({ ratios }: { ratios: readonly ModelRatio[] }) {
  const grid = ratioGrid(ratios);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Model ratios</h2>
        <span className="card-subtitle">last 4 weeks, active use</span>
        <InfoTip label="About model ratios">
          An hour on the row's model uses as much of your limit as this many hours on the column's, with the work you give each.
          {'\n'}
          The range shows how sure that is.
        </InfoTip>
      </div>
      {ratios.length === 0
        ? <p className="note">Needs two models with at least 2 hours of active use each, on at least 2 days.</p>
        : (
            <TableScroll>
              <table className="table ratio-table">
                <colgroup />
                {grid.columns.map(family => <colgroup key={family} span={3} />)}
                <thead>
                  <tr>
                    <th rowSpan={2} scope="col">1 h of</th>
                    {grid.columns.map(family => (
                      <th className="ratio-start ratio-model" colSpan={3} key={family} scope="colgroup">
                        <FamilyName family={family} />
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {grid.columns.map(family => (
                      <Fragment key={family}>
                        <th className="ratio-start" scope="col">Hours</th>
                        <th scope="col">Price/token</th>
                        <th scope="col">Tokens/h</th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map(from => (
                    <tr key={from}>
                      <th scope="row">
                        {/* The corner head says it on a desktop; a phone's stacked rows lose the heads. */}
                        <span aria-hidden="true" className="ratio-of">1 h of</span>
                        <FamilyName family={from} />
                      </th>
                      {grid.columns.map((to) => {
                        const ratio = grid.cell(from, to);
                        return ratio ? <RatioCells key={to} ratio={ratio} /> : <EmptyCells key={to} />;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
    </section>
  );
}
