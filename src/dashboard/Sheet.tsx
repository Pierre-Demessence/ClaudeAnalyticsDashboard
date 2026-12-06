import type { ReactNode, RefObject } from 'react';

import { Drawer } from '@base-ui/react/drawer';

interface Props {
  children: ReactNode;
  /** The name read out when the sheet shows no title of its own. */
  label: string;
  open: boolean;
  /** A visible title above the content. */
  title?: string;
  /** Presses inside it do not close the sheet (the bottom bar, which stays usable under the scrim). */
  stayOpenIn?: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * A bottom sheet of the phone shell. A scrim tap, Escape or a swipe down closes it.
 * The scrim stops above the bottom bar, so the bar stays in reach.
 */
export function Sheet({ children, label, onClose, open, stayOpenIn, title }: Props) {
  return (
    <Drawer.Root
      modal="trap-focus"
      onOpenChange={(next, details) => {
        const target = details.event?.target;
        if (!next && !(details.reason === 'outside-press' && target instanceof Node && stayOpenIn?.current?.contains(target)))
          onClose();
      }}
      open={open}
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="sheet-backdrop" />
        <Drawer.Viewport className="sheet-viewport">
          <Drawer.Popup className="sheet-popup">
            <span aria-hidden="true" className="sheet-grip" />
            <Drawer.Title className={title ? 'sheet-title' : 'visually-hidden'}>{title ?? label}</Drawer.Title>
            <Drawer.Content className="sheet-content">{children}</Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
