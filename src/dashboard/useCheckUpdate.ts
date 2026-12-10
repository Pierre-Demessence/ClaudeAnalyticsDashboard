import { useState } from 'react';

import type { UpdateView } from '@/dashboard/useUpdate';

import { useToast } from '@/dashboard/useToast';

/** What the check button's tooltip and label say. */
export const CHECK_LABEL = 'Check for a new version now';

/** Asks npm for the latest release, and tells the user what it found. `checking` is true while the request runs. */
export function useCheckUpdate(update: UpdateView) {
  const toast = useToast();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    if (checking || !update.onCheck)
      return;
    setChecking(true);
    try {
      const { latest } = await update.onCheck();
      toast(latest ? `Version ${latest} is out` : 'You have the latest version');
    }
    catch {
      toast('Could not reach npm to check', 'error');
    }
    finally {
      setChecking(false);
    }
  };
  return { check, checking };
}
