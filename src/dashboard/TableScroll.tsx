import type { ReactNode } from 'react';

import { useLayoutEffect, useRef } from 'react';

/** The text of a column head, without the parts only a screen reader gets. */
function headText(head: Element): string {
  const copy = head.cloneNode(true) as Element;
  copy.querySelectorAll('.visually-hidden').forEach(hidden => hidden.remove());
  return copy.textContent.trim();
}

/**
 * One label per column: every head above it, top row first, joined with " · ".
 * A head spanning columns (`colSpan`) labels each of them; one spanning rows (`rowSpan`) is counted once.
 */
function columnLabels(table: HTMLTableElement): string[] {
  const parts: (string[] | undefined)[] = [];
  // Per column, the head rows still covered by a head from a row above.
  let covered: (number | undefined)[] = [];
  for (const row of table.querySelectorAll('thead tr')) {
    let column = 0;
    for (const head of row.children) {
      while ((covered[column] ?? 0) > 0)
        column++;
      const span = (head as HTMLTableCellElement).colSpan || 1;
      const text = headText(head);
      for (let i = column; i < column + span; i++) {
        if (text)
          (parts[i] ??= []).push(text);
        covered[i] = (head as HTMLTableCellElement).rowSpan || 1;
      }
      column += span;
    }
    covered = Array.from(covered, rows => Math.max(0, (rows ?? 0) - 1));
  }
  return Array.from(parts, labels => labels?.join(' · ') ?? '');
}

/**
 * Copies each column head onto the cells below it, for the stacked rows of the phone (`phone.css` prints it before the value),
 * and marks the cells with nothing in them (`:empty` misses a cell holding only a blank text node).
 */
function labelCells(root: HTMLElement): void {
  for (const table of root.querySelectorAll('table')) {
    const labels = columnLabels(table);
    for (const row of table.querySelectorAll('tbody tr, tfoot tr')) {
      Array.from(row.children).forEach((cell, index) => {
        if (labels[index])
          cell.setAttribute('data-label', labels[index]);
        else
          cell.removeAttribute('data-label');
        if (cell.children.length === 0 && !cell.textContent.trim())
          cell.setAttribute('data-empty', '');
        else
          cell.removeAttribute('data-empty');
      });
    }
  }
}

/**
 * A table that scrolls sideways inside its card from 768 px up, and stacks each row
 * (its first cell as the title, the others as "head: value" lines) on a phone.
 * The labels come from the heads, so a table needs no markup of its own for them.
 */
export function TableScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The table's rows may change without this component rendering again (a child with its own state).
  useLayoutEffect(() => {
    const root = ref.current!;
    labelCells(root);
    const observer = new MutationObserver(() => labelCells(root));
    observer.observe(root, { characterData: true, childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return <div className="table-scroll" ref={ref}>{children}</div>;
}
