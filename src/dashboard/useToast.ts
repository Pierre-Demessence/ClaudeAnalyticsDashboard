import { Toast } from '@base-ui/react/toast';
import { useCallback } from 'react';

/** Shows a confirmation toast. */
export function useToast(): (message: string) => void {
  const manager = Toast.useToastManager();
  return useCallback((message: string) => {
    manager.add({ title: message });
  }, [manager]);
}
