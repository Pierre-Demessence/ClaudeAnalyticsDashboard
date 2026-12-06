import { RefreshCw } from 'lucide-react';

import type { Summary } from '@/dashboard/api';

import { formatDateTime, formatRelative } from '@/dashboard/format';
import { useNow } from '@/dashboard/useNow';
import { useTip } from '@/dashboard/useTip';

/** When the last plan-limit reading was taken. */
export function LastReading({ summary }: { summary: Summary }) {
  const now = useNow();
  const tip = useTip();
  const readAt = summary.current?.readAt;
  return (
    <span className="last-reading" {...tip(readAt ? `Last plan-limit reading: ${formatDateTime(readAt)}` : 'No plan-limit reading for the current week yet.')}>
      {readAt ? `Last reading ${formatRelative(readAt, now)}` : 'No reading yet'}
    </span>
  );
}

interface RefreshProps {
  busy: boolean;
  endpointEnabled: boolean;
  /** Only the icon, for the phone's header. */
  iconOnly?: boolean;
  onRefresh: () => void;
}

/** Imports the transcripts now; disabled and spinning while a request runs. */
export function RefreshButton({ busy, endpointEnabled, iconOnly, onRefresh }: RefreshProps) {
  const tip = useTip();
  return (
    <button
      aria-busy={busy}
      aria-label={iconOnly ? 'Refresh' : undefined}
      className={iconOnly ? 'phone-round' : undefined}
      disabled={busy}
      onClick={onRefresh}
      {...tip(endpointEnabled
        ? 'Imports transcripts and calls the usage endpoint now.\nThe endpoint is rate-limited, so avoid repeated clicks.'
        : 'Imports transcripts now.')}
      type="button"
    >
      <RefreshCw aria-hidden="true" className={busy ? 'spin' : undefined} size={iconOnly ? 18 : 14} />
      {!iconOnly && 'Refresh'}
    </button>
  );
}
