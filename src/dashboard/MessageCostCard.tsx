import type { Activity } from '@/core/activity';

import { formatDateTime, formatInteger, formatUsd } from '@/dashboard/format';
import { logHeight } from '@/dashboard/tokensData';
import { causeText } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/costs.css';
import '@/dashboard/tokens.css';

const BIN_LABELS = ['<1¢', '1–3¢', '3–10¢', '10–30¢', '30¢–$1', '$1–3', '$3–10', '>$10'];
/** The first bin of a message over $1: those bars are red. */
const FIRST_OVER_DOLLAR = 5;

/** The range's message costs and the most expensive messages. */
export function MessageCostCard({ messageCost }: { messageCost: Activity['messageCost'] }) {
  const { bins, outlierCount, outliers } = messageCost;
  const max = Math.max(...bins);
  const tip = useTip();

  return (
    <section className="card cost-card token-card">
      <div className="card-head">
        <h2>Cost per message</h2>
        {max > 0 && <span className="card-subtitle">{`${formatInteger(bins.reduce((sum, n) => sum + n, 0))} messages, bar heights on a log scale`}</span>}
      </div>
      {max === 0
        ? <p className="empty">No usage in this range.</p>
        : (
            <>
              <div className="cost-bins" role="img" aria-label={`Messages per cost range: ${bins.map((n, i) => `${BIN_LABELS[i]} ${n}`).join(', ')}`}>
                {bins.map((count, i) => (
                  <div className="cost-bin" key={BIN_LABELS[i]}>
                    <span>{count}</span>
                    <span className={i >= FIRST_OVER_DOLLAR ? 'cost-bin-bar over' : 'cost-bin-bar'} style={{ height: `${logHeight(count, max) * 0.85}%` }} />
                  </div>
                ))}
              </div>
              <div className="cost-bin-labels" aria-hidden="true">
                {BIN_LABELS.map(label => <span key={label}>{label}</span>)}
              </div>
              <h3 className="spend-label">
                Over $1
                {outlierCount > outliers.length && <span className="secondary">{` · the ${outliers.length} costliest of ${outlierCount}`}</span>}
              </h3>
              {outliers.length === 0
                ? <p className="note">No message reached $1.</p>
                : (
                    <div className="cost-scroll">
                      <table className="cost-table outlier-table">
                        <thead>
                          <tr>
                            <th scope="col">When</th>
                            <th scope="col">Project</th>
                            <th scope="col">Why it cost so much</th>
                            <th scope="col">Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {outliers.map(o => (
                            <tr key={`${o.ts}|${o.path}|${o.cost}`}>
                              <th scope="row"><span className="cost-name">{formatDateTime(o.ts)}</span></th>
                              <td className="cost-meta outlier-project" {...tip(o.path)}>{o.name}</td>
                              <td className="cost-meta outlier-why">{causeText(o)}</td>
                              <td className="cost-cost">{formatUsd(o.cost)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
            </>
          )}
    </section>
  );
}
