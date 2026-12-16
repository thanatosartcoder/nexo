import { contentWords, formatHandoff, type ContextStore, type Memory } from '@hub/context-hub';
import type { SimilarWork, TaskStatus } from '@hub/shared';

/** Share of the new task's words found in a previous one (0–1). */
const KEYWORD_MIN = 0.6;
/** L2 distance between normalized embeddings (≈ cosine ≥ 0.68). */
const SEMANTIC_MAX = 0.8;

interface TaskLike {
  id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
}

/**
 * Previous tasks that look like this one (Plan 2, Fase 5.3): keyword overlap
 * with their titles, plus semantic neighbours among handoffs. Local only: no
 * model is called.
 */
export async function findSimilarWork(
  target: TaskLike,
  others: TaskLike[],
  memory: Memory,
  store: ContextStore,
  k = 3,
): Promise<SimilarWork[]> {
  const words = contentWords(`${target.title} ${target.description ?? ''}`);
  if (words.size === 0) return [];
  const byId = new Map(others.filter((t) => t.id !== target.id && t.status !== 'todo').map((t) => [t.id, t]));
  const scores = new Map<string, { score: number; why: SimilarWork['why'] }>();
  const keep = (id: string, score: number, why: SimilarWork['why']) => {
    if (score > (scores.get(id)?.score ?? 0)) scores.set(id, { score, why });
  };

  for (const t of byId.values()) {
    const theirs = contentWords(`${t.title} ${t.description ?? ''}`);
    let shared = 0;
    for (const w of words) if (theirs.has(w)) shared++;
    const overlap = shared / words.size;
    if (overlap >= KEYWORD_MIN) keep(t.id, overlap, 'palabras');
  }

  for (const hit of await memory.nearest(`${target.title}\n${target.description ?? ''}`, 8, 'handoff')) {
    if (hit.distance > SEMANTIC_MAX) continue;
    const taskId = /^Traspaso de la tarea (\S+)/.exec(hit.text)?.[1];
    if (taskId && byId.has(taskId)) keep(taskId, 1 - hit.distance / 2, 'significado');
  }

  return [...scores.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, k)
    .map(([id, s]) => {
      const t = byId.get(id)!;
      const h = store.getHandoff(id);
      return {
        taskId: id,
        title: t.title,
        status: t.status,
        score: Math.round(s.score * 100) / 100,
        why: s.why,
        ...(h ? { handoffId: h.id, summary: h.payload.done.slice(0, 3).join(' · ') || h.payload.goal } : {}),
      };
    });
}

/** Prompt for a run that starts from a similar task's handoff instead of from scratch. */
export function reusePrompt(title: string, description: string | undefined, from: { title: string; status: TaskStatus; worktree?: string }, handoff: Parameters<typeof formatHandoff>[0]): string {
  const where =
    from.status === 'done'
      ? 'Su trabajo ya está fusionado en la rama principal: búscalo en el código.'
      : 'Su trabajo aún no está fusionado (está en su propio worktree): úsalo como referencia, no lo copies a ciegas.';
  return [
    [title, description].filter(Boolean).join('\n\n'),
    `## Trabajo previo parecido\nLa tarea «${from.title}» resolvió algo similar. ${where}\n\n${formatHandoff(handoff)}`,
    'Reutiliza sus decisiones, archivos y enfoque en lo que sirva para esta tarea; no repitas la investigación que ya está hecha.',
  ].join('\n\n');
}
