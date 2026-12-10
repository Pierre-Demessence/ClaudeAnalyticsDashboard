import type { ReactNode } from 'react';

import { Toast } from '@base-ui/react/toast';
import { CircleCheck, CircleX, X } from 'lucide-react';

/** How long a confirmation stays. */
const TOAST_MS = 4000;

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map(toast => (
    <Toast.Root className="toast" key={toast.id} toast={toast}>
      <Toast.Content className="toast-content">
        {toast.type === 'error'
          ? <CircleX aria-hidden="true" className="icon-inline icon-critical" size={18} />
          : <CircleCheck aria-hidden="true" className="icon-inline icon-good" size={18} />}
        <Toast.Title className="toast-title" />
        <Toast.Close aria-label="Dismiss" className="icon-button toast-close">
          <X aria-hidden="true" size={16} />
        </Toast.Close>
      </Toast.Content>
    </Toast.Root>
  ));
}

/** Owns the toasts: a confirmation leaves on its own after a few seconds. */
export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider timeout={TOAST_MS}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="toast-viewport">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
