import { useHub } from '../../state/store';

/** Whether the mascot is on. Undefined setting = on. */
export function useMascotEnabled(): boolean {
  return useHub((s) => s.settings?.mascot !== false);
}
