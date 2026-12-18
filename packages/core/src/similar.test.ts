import { describe, expect, it } from 'vitest';
import type { ContextStore, Memory } from '@hub/context-hub';
import { findSimilarWork, reusePrompt } from './similar';

const tasks = [{ id: 'task-old', title: 'zzz', status: 'done' as const }];
const target = { id: 'task-new', title: 'qqq', status: 'todo' as const };

async function similarFrom(hitText: string) {
  const memory = { nearest: async () => [{ text: hitText, distance: 0.1 }] } as unknown as Memory;
  const store = { getHandoff: () => undefined } as unknown as ContextStore;
  return findSimilarWork(target, tasks, memory, store);
}

describe('findSimilarWork handoff formats', () => {
  it('reads the task id from an old Spanish handoff', async () => {
    expect((await similarFrom('Traspaso de la tarea task-old (desde gemini)\n\nObjetivo: x')).map((s) => s.taskId)).toEqual(['task-old']);
  });

  it('reads the task id from a new English handoff', async () => {
    expect((await similarFrom('Handoff for task task-old (from gemini)\n\nGoal: x')).map((s) => s.taskId)).toEqual(['task-old']);
  });
});

describe('reusePrompt', () => {
  it('is English and keeps the person text untouched', () => {
    const handoff = { id: 'h', taskId: 't', payload: { taskId: 't', goal: 'Exportar', done: [], pending: [], files: [], decisions: [] }, at: '' };
    const p = reusePrompt('Exportar año', undefined, { title: 'Ventas', status: 'done' }, handoff);
    expect(p).toContain('## Similar previous work\nThe task "Ventas" solved something similar.');
    expect(p).toContain('Goal: Exportar');
  });
});
