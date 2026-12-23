import type { Savings } from '@/core/insights';

import { BarList } from '@/dashboard/BarList';
import { formatUsdAmount } from '@/dashboard/format';
import { savingsRows } from '@/dashboard/insightsData';
import { Tile } from '@/dashboard/Tile';
import '@/dashboard/insights.css';

/** A difference between two of the costs: a saving, or what was added where it came out dearer. */
function Difference({ added, amount, saved }: { added: string; amount: number; saved: string }) {
  // Half a cent: a difference of nothing must not read as added by the floats' rounding.
  return <Tile label={amount > -0.005 ? saved : added} value={formatUsdAmount(Math.abs(amount))} />;
}

/** What the same tokens would have cost without a cache, and on Opus: the two differences add up to the whole one. */
export function SavingsCard({ savings }: { savings: Savings }) {
  return (
    <section className="card insight-card savings-card">
      <div className="card-head">
        <h2>What it would have cost</h2>
      </div>
      <BarList className="savings-bars" rows={savingsRows(savings)} />
      <div className="insight-figures">
        <Difference added="The cache adds" amount={savings.uncached - savings.actual} saved="Saved by the cache" />
        <Difference added="Pricier models add" amount={savings.opus - savings.uncached} saved="By cheaper models" />
      </div>
    </section>
  );
}
