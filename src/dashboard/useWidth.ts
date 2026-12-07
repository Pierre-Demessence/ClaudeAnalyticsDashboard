import { useLayoutEffect, useRef, useState } from 'react';

/** The width and height in px of the element behind `ref`, kept up to date; undefined until measured (and where nothing can be: tests). */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ height: number; width: number }>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined')
      return;
    const observer = new ResizeObserver(([entry]) => {
      const next = { height: Math.round(entry!.contentRect.height), width: Math.round(entry!.contentRect.width) };
      // The same object when nothing changed once rounded, so the charts do not redraw.
      setSize(size => (size?.height === next.height && size.width === next.width ? size : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { height: size?.height, ref, width: size?.width };
}
