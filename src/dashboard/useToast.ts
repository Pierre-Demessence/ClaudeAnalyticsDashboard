import { Toast } from '@base-ui/react/toast';
import { useCallback } from 'react';

/** Shows a confirmation toast, or with `'error'` one for a request that failed. */
export function useToast(): (message: string, kind?: 'error') => void {
  const manager = Toast.useToastManager();
  return useCallback((message: string, kind?: 'error') => {
    manager.add({ title: message, type: kind });
  }, [manager]);
}
