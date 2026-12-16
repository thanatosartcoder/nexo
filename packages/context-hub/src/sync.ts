import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Instruction files each CLI reads, generated from the single CONTEXT.md (SPEC §6.2). */
export const GENERATED_FILES = ['CLAUDE.md', 'GEMINI.md', 'AGENTS.md'] as const;

const HEADER = /^<!-- generado por Hub IA desde CONTEXT\.md · no editar · hash:([0-9a-f]{12}) -->\n/;

export type SyncStatus =
  | 'written' //   created or refreshed
  | 'unchanged' // already up to date
  | 'edited' //   generated earlier, then edited by hand: left alone, offer to merge
  | 'foreign'; // a user-owned file without our header: never overwritten

export interface SyncResult {
  file: string;
  status: SyncStatus;
  /** Body of an edited/foreign file, so the UI can offer to fold it into CONTEXT.md. */
  body?: string;
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

function render(master: string): string {
  const body = master.endsWith('\n') ? master : master + '\n';
  return `<!-- generado por Hub IA desde CONTEXT.md · no editar · hash:${hash(body)} -->\n${body}`;
}

/** Keeps CLAUDE.md / GEMINI.md / AGENTS.md in sync with CONTEXT.md without clobbering manual edits. */
export function syncInstructionFiles(repoPath: string): SyncResult[] {
  const masterFile = join(repoPath, 'CONTEXT.md');
  if (!existsSync(masterFile)) return [];
  const wanted = render(readFileSync(masterFile, 'utf8'));

  return GENERATED_FILES.map((file): SyncResult => {
    const path = join(repoPath, file);
    if (!existsSync(path)) {
      writeFileSync(path, wanted);
      return { file, status: 'written' };
    }
    const current = readFileSync(path, 'utf8');
    if (current === wanted) return { file, status: 'unchanged' };

    const m = current.match(HEADER);
    if (!m) return { file, status: 'foreign', body: current };
    const body = current.slice(m[0].length);
    if (hash(body) !== m[1]) return { file, status: 'edited', body };

    writeFileSync(path, wanted);
    return { file, status: 'written' };
  });
}
