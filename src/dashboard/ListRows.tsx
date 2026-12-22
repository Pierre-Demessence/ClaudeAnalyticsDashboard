import { ChevronRight } from 'lucide-react';

import '@/dashboard/list.css';

/** A row of a phone list: a name over a line of detail, then one figure. */
export interface ListRow {
  id: string;
  name: string;
  /** The page it opens. */
  href: string;
  sub: string;
  value: string;
}

/** The phone's rows, each one link to its page. */
export function ListRows({ rows }: { rows: readonly ListRow[] }) {
  return (
    <ul className="list-rows">
      {rows.map(row => (
        <li key={row.id}>
          <a href={row.href}>
            <span className="list-main">
              <span className="list-title">{row.name}</span>
              <span className="list-sub">{row.sub}</span>
            </span>
            <span className="list-value">{row.value}</span>
            <ChevronRight aria-hidden="true" size={16} />
          </a>
        </li>
      ))}
    </ul>
  );
}
