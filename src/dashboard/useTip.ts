import type { FocusEvent, PointerEvent, ReactNode } from 'react';

import { createContext, use, useCallback } from 'react';

export interface TipApi {
  hide: (anchor: Element) => void;
  show: (anchor: Element, content: ReactNode) => void;
}

/** Provided by `TipProvider` (Tip.tsx); without it, tooltips are inert. */
export const TipContext = createContext<TipApi | undefined>(undefined);

export interface TipOptions {
  /** False for dense marks (heatmap cells) that would flood the tab order. */
  focusable?: boolean;
  /** Only when the element's text is cut off: a tooltip repeating text in full view says nothing. */
  whenClipped?: boolean;
}

/** Cut off itself, or in one of the parts it is laid out in. */
const isClipped = (element: Element) => [element, ...element.children].some(part => part.scrollWidth > part.clientWidth);

/**
 * Returns `tip(content, options)`, the props that give an element a tooltip:
 * shown on mouse hover, keyboard focus and tap.
 */
export function useTip() {
  const api = use(TipContext);
  return useCallback((content: ReactNode, { focusable = true, whenClipped = false }: TipOptions = {}) => {
    const show = (anchor: Element) => {
      if (!whenClipped || isClipped(anchor))
        api?.show(anchor, content);
    };
    return {
      // Left out, not undefined: a Base UI item that spreads these props keeps its own roving `tabIndex`.
      ...(focusable ? { tabIndex: 0 } : {}),
      onBlur: (e: FocusEvent<Element>) => api?.hide(e.currentTarget),
      onFocus: (e: FocusEvent<Element>) => show(e.currentTarget),
      onPointerEnter: (e: PointerEvent<Element>) => {
        if (e.pointerType === 'mouse')
          show(e.currentTarget);
      },
      onPointerLeave: (e: PointerEvent<Element>) => {
        if (e.pointerType === 'mouse')
          api?.hide(e.currentTarget);
      },
      onPointerUp: (e: PointerEvent<Element>) => {
        if (e.pointerType !== 'mouse')
          show(e.currentTarget);
      },
    };
  }, [api]);
}
