import type { ReasonRow } from '@/dashboard/toolsData';

import { BarList } from '@/dashboard/BarList';
import { formatInteger } from '@/dashboard/format';
import { formatPart } from '@/dashboard/toolsData';
import '@/dashboard/list.css';
import '@/dashboard/tools.css';

/** Why the calls of the period failed: each reason with its failures and its part of them. `known` as on the tiles. */
export function ReasonsCard({ known, rows }: { known: boolean; rows: readonly ReasonRow[] }) {
  return (
    <section className="card insight-card reasons-card">
      <div className="card-head">
        <h2>Why calls fail</h2>
      </div>
      {known && rows.length > 0
        ? <BarList after={row => formatPart(row.part)} className="failure-bars" format={formatInteger} rows={rows} />
        : <p className="empty list-none">{known ? 'No tool call failed in this period.' : 'Not recorded for all of this period.'}</p>}
    </section>
  );
}
