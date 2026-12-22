import type { ReactNode } from 'react';

import { ArrowDown, ArrowUp } from 'lucide-react';

import type { Sort } from '@/dashboard/listSort';

export interface Column<Id extends string> {
  id: Id;
  /** Sizes and aligns the column; `list-left` for a text. */
  className: string;
  label: string;
}

interface Props<Id extends string> {
  columns: readonly Column<Id>[];
  /** A cell after the columns, which sorts nothing. */
  end?: ReactNode;
  sort: Sort<Id>;
  /** Absent for a list in one order: its heads name the columns only. */
  onSort?: (by: Id) => void;
}

/** A list table's column heads, each sorting by its column. */
export function SortHead<Id extends string>({ columns, end, onSort, sort }: Props<Id>) {
  const Arrow = sort.up ? ArrowUp : ArrowDown;
  return (
    <thead>
      <tr>
        {columns.map(({ id, className, label }) => (
          <th aria-sort={onSort && sort.by === id ? (sort.up ? 'ascending' : 'descending') : undefined} className={className} key={id} scope="col">
            {onSort
              ? (
                  <button onClick={() => onSort(id)} type="button">
                    {label}
                    {sort.by === id && <Arrow aria-hidden="true" size={12} />}
                  </button>
                )
              : <span className="list-head">{label}</span>}
          </th>
        ))}
        {end}
      </tr>
    </thead>
  );
}
