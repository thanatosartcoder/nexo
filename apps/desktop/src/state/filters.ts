import { create } from 'zustand';
import type { Provider, Task, TaskStatus } from '@hub/shared';

export interface Filters {
  provider?: Provider;
  level?: 'low' | 'mid' | 'high';
  status?: TaskStatus;
  /** Flow filter: undefined = all, '__any__' = with flow, '__none__' = without flow, or specific workflow slug. */
  workflow?: string;
}

interface FilterState extends Filters {
  set: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
}

export const useFilters = create<FilterState>((set) => ({
  set: (key, value) => set({ [key]: value } as Partial<FilterState>),
}));

export function matchesFilters(task: Task, f: Filters): boolean {
  if (f.provider && task.model.provider !== f.provider) return false;
  if (f.status && task.status !== f.status) return false;
  if (f.level === 'low' && task.level > 2) return false;
  if (f.level === 'mid' && task.level !== 3) return false;
  if (f.level === 'high' && task.level < 4) return false;
  if (f.workflow === '__any__' && !task.workflowSlug) return false;
  if (f.workflow === '__none__' && task.workflowSlug) return false;
  if (f.workflow && f.workflow !== '__any__' && f.workflow !== '__none__' && task.workflowSlug !== f.workflow) return false;
  return true;
}
