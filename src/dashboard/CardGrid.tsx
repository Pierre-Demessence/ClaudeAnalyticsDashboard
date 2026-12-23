import type { ReactNode } from 'react';

/** Widths a cell can take, in twelfths of the row: 12 divides into halves, thirds, 2:1, (span 8) the Activity row's 8/4 and (span 5) Insights' 5/7. */
export type Span = 4 | 5 | 6 | 7 | 8 | 12;

/**
 * A 12-column grid for cards shown side by side. Cells of a row stretch to the
 * row's height, so pair cards of similar height: a short card next to a tall
 * one leaves empty space in it. Below 900px every cell takes the full width;
 * with `wide`, below a grid width of 1440px, for tables too wide for half of a smaller one;
 * with `dense`, below a grid width of 900px, for cards too full for a third of a smaller one.
 */
export function CardGrid({ children, dense, wide }: { children: ReactNode; dense?: boolean; wide?: boolean }) {
  return <div className={['card-grid', dense && 'card-grid-dense', wide && 'card-grid-wide'].filter(Boolean).join(' ')}>{children}</div>;
}

export function Cell({ children, span }: { children: ReactNode; span: Span }) {
  return <div className={`card-cell span-${span}`}>{children}</div>;
}
