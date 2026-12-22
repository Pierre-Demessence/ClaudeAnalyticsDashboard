import { X } from 'lucide-react';

import '@/dashboard/usageEmpty.css';

/**
 * Nothing to show: one card saying why, in place of the view's content; with `onClear`, the filters are the reason,
 * and `message` names another one.
 */
export function UsageEmpty({ message, onClear }: { message?: string; onClear?: () => void }) {
  return (
    <section className="card usage-empty">
      <p className="empty">{message ?? (onClear ? 'No usage matches these filters.' : 'No usage in this period.')}</p>
      {onClear && (
        <button onClick={onClear} type="button">
          <X aria-hidden="true" size={14} />
          Clear filters
        </button>
      )}
    </section>
  );
}
