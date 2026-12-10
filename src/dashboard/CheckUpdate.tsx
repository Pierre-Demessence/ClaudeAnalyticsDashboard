import { RefreshCw } from 'lucide-react';

/** The refresh icon of the check button, spinning while the check runs. */
export function CheckIcon({ checking }: { checking: boolean }) {
  return <RefreshCw aria-hidden="true" className={checking ? 'spin' : undefined} size={14} />;
}
