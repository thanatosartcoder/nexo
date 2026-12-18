import { memorySectionsMarkdown, type MemoryEntry, type MemorySectionKind } from '@hub/shared';
import type { MessageKey, t as T } from '../i18n';

const HEADING: Record<MemorySectionKind, MessageKey> = {
  goal: 'context.memory.handoff.goal',
  done: 'context.memory.handoff.done',
  pending: 'context.memory.handoff.pending',
  decisions: 'context.memory.handoff.decisions',
  risks: 'context.memory.handoff.risks',
};

/** A memory entry's title in the UI language (untitled handoffs are named by their task id). */
export function memoryTitle(entry: Pick<MemoryEntry, 'title' | 'untitledId'>, t: typeof T): string {
  return entry.untitledId ? t('context.memory.handoff.untitled', { id: entry.untitledId }) : entry.title;
}

/** A memory entry's body; handoff sections get their headings in the UI language. */
export function memoryBody(entry: Pick<MemoryEntry, 'body' | 'sections'>, t: typeof T): string {
  if (!entry.sections?.length) return entry.body;
  return memorySectionsMarkdown(entry.sections, (k) => (k in HEADING ? t(HEADING[k as MemorySectionKind]) : k));
}
