import type { ReactNode } from 'react';

import { CircleAlert, CircleArrowDown, CircleCheck, Info, TriangleAlert } from 'lucide-react';

import type { VerdictKind } from '@/dashboard/verdict';

/** `big`: more than needed. Red like `cap`, with its own icon so the two read apart without color. */
export type BoxKind = VerdictKind | 'big';

const ICONS: Record<BoxKind, (size: number) => ReactNode> = {
  big: size => <CircleArrowDown aria-hidden="true" className="icon-critical" size={size} />,
  cap: size => <TriangleAlert aria-hidden="true" className="icon-critical" size={size} />,
  good: size => <CircleCheck aria-hidden="true" className="icon-good" size={size} />,
  info: size => <Info aria-hidden="true" className="icon-info" size={size} />,
  tight: size => <CircleAlert aria-hidden="true" className="icon-warning" size={size} />,
};

/** The icon of a verdict: each kind has its own shape, so none relies on its color. */
export function VerdictIcon({ kind, size = 18 }: { kind: BoxKind; size?: number }) {
  return ICONS[kind](size);
}

/** A one-line verdict: an icon, a bold title and a detail, on a tinted background. */
export function VerdictBox({ detail, kind, title }: { detail?: ReactNode; kind: BoxKind; title: string }) {
  return (
    <p className={`verdict verdict-${kind}`}>
      <VerdictIcon kind={kind} />
      <span>
        <strong>{title}</strong>
        {detail && (
          <>
            {' '}
            {detail}
          </>
        )}
      </span>
    </p>
  );
}
