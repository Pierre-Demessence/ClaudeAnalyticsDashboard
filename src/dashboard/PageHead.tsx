import type { ReactNode } from 'react';

import { ChevronLeft } from 'lucide-react';

import type { ViewId } from '@/dashboard/tabs';

import { viewLabel } from '@/dashboard/tabs';
import '@/dashboard/pageHead.css';

/** The desktop head of a page within a tab: the way back to its list, above what names it (`children`). */
export function PageHead({ children, href, list }: { children: ReactNode; href: string; list: ViewId }) {
  return (
    <div className="page-head">
      <a className="page-back" href={href}>
        <ChevronLeft aria-hidden="true" size={14} />
        {viewLabel(list)}
      </a>
      <div className="page-heading">{children}</div>
    </div>
  );
}
