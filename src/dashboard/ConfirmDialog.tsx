import type { ReactNode } from 'react';

import { AlertDialog } from '@base-ui/react/alert-dialog';

interface Props {
  children: ReactNode;
  confirmLabel: string;
  icon?: ReactNode;
  open: boolean;
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/** A modal question: focus is trapped inside, Escape cancels, and a click outside does not. Open it from inside another dialog to stack on it. */
export function ConfirmDialog({ children, confirmLabel, icon, onCancel, onConfirm, open, title }: Props) {
  return (
    <AlertDialog.Root onOpenChange={next => !next && onCancel()} open={open}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="dialog-backdrop" />
        <AlertDialog.Popup className="dialog-popup confirm-dialog">
          <AlertDialog.Title className="confirm-dialog-title">
            {icon}
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="confirm-dialog-body" render={<div />}>{children}</AlertDialog.Description>
          <div className="confirm-dialog-actions">
            <button onClick={onCancel} type="button">Cancel</button>
            <button className="primary" onClick={onConfirm} type="button">{confirmLabel}</button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
