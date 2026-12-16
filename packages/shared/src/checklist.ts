/** Parsed Markdown checklist item from a task description (Plan 4, Fase 11.2). */
export interface ChecklistItem {
  index: number;
  lineIndex: number;
  text: string;
  checked: boolean;
}

const CHECKBOX_RE = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$/;

/** Extracts GFM task-list items (`- [ ] ...` / `- [x] ...`) from a Markdown description. */
export function parseChecklist(description?: string): ChecklistItem[] {
  if (!description) return [];
  const items: ChecklistItem[] = [];
  const lines = description.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = CHECKBOX_RE.exec(lines[i]!);
    if (!m) continue;
    items.push({
      index: items.length,
      lineIndex: i,
      checked: m[2]!.toLowerCase() === 'x',
      text: m[4]!.trim(),
    });
  }
  return items;
}

/** Counts completed vs. total checklist items in a task description. */
export function checklistProgress(description?: string): { done: number; total: number } {
  const items = parseChecklist(description);
  let done = 0;
  for (const it of items) if (it.checked) done++;
  return { done, total: items.length };
}

/** Toggles the N-th checklist item (0-based) between `- [ ]` and `- [x]`. */
export function toggleChecklistItem(description: string, index: number): string {
  const lines = description.split(/\r?\n/);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = CHECKBOX_RE.exec(lines[i]!);
    if (!m) continue;
    if (seen === index) {
      const next = m[2]!.toLowerCase() === 'x' ? ' ' : 'x';
      lines[i] = `${m[1]}${next}${m[3]}${m[4]}`;
      return lines.join('\n');
    }
    seen++;
  }
  return description;
}

/** Appends a new unchecked Markdown checklist item to a task description. */
export function appendChecklistItem(description: string | undefined, text: string): string {
  const clean = text.trim();
  if (!clean) return description ?? '';
  const line = `- [ ] ${clean}`;
  const base = (description ?? '').trimEnd();
  if (!base) return line;
  const lines = base.split(/\r?\n/);
  const lastIsCheckbox = CHECKBOX_RE.test(lines.at(-1) ?? '');
  return `${base}${lastIsCheckbox ? '\n' : '\n\n'}${line}`;
}
