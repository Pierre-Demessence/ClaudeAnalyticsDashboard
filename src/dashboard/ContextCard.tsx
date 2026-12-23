import type { Insights } from '@/core/insights';
import type { CarriedRow } from '@/dashboard/insightsData';
import type { Metric } from '@/dashboard/usageData';

import { formatTokenCount } from '@/dashboard/format';
import { carriedRows, plural } from '@/dashboard/insightsData';
import { Readout } from '@/dashboard/Readout';
import { InfoTip } from '@/dashboard/Tip';
import { formatAmount } from '@/dashboard/usageData';
import { useTip } from '@/dashboard/useTip';
import '@/dashboard/insights.css';

/** A tool's row; its screenshots are in its readout. */
function ToolRow({ metric, row }: { metric: Metric; row: CarriedRow }) {
  const tip = useTip();
  const readout = row.images > 0 ? tip(<Readout title={row.label} value={plural(row.images, 'screenshot')} />) : {};
  return (
    <tr className={row.muted ? 'muted' : undefined} {...readout}>
      <th scope="row">
        {/* The readout of a row that has one already gives the whole name. */}
        <span className="carried-name" {...row.images > 0 ? {} : tip(row.label, { focusable: false, whenClipped: true })}>{row.label}</span>
      </th>
      <td className="carried-bar">
        <span aria-hidden="true" className="insight-track">
          {row.value > 0 && <span className={row.muted ? 'insight-fill muted' : 'insight-fill'} style={{ width: `${row.share * 100}%` }} />}
        </span>
      </td>
      <td>{formatTokenCount(row.added)}</td>
      <td><strong>{formatAmount(metric)(row.value)}</strong></td>
    </tr>
  );
}

/** What each tool's results added to the context, and what reading it again came to. */
export function ContextCard({ carrying, metric }: { carrying: Insights['carrying']; metric: Metric }) {
  const rows = carriedRows(carrying, metric);
  return (
    <section className="card insight-card context-card">
      <div className="card-head">
        <h2>What stays in the context</h2>
        <InfoTip label="About what stays in the context">
          An estimate: the tokens a tool&apos;s results added, and how often later calls read them again.
        </InfoTip>
      </div>
      {rows.length === 0
        ? <p className="empty insight-none">No tool results in this period.</p>
        : (
            <table className="carried-table">
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th className="carried-bar" scope="col"><span className="visually-hidden">Relative size</span></th>
                  <th scope="col">Added</th>
                  <th scope="col">Read again</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => <ToolRow key={row.id} metric={metric} row={row} />)}
              </tbody>
            </table>
          )}
    </section>
  );
}
