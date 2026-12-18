#!/usr/bin/env node
// Finds user-facing text that bypasses t() (spec Fase 18 §6). Heuristic by design: no parser.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

/** Files already migrated: any finding here fails the check. Later batches append to this list. */
export const MIGRATED = [
  'state/store.ts',
  'state/openWorktree.ts',
  'components/TopBar.tsx',
  'components/IconRail.tsx',
  'components/fields.tsx',
  'components/primitives.tsx',
  'components/Toasts.tsx',
  'components/SwitchNotice.tsx',
  'components/CoreGate.tsx',
  'state/core.ts',
  'screens/MapScreen.tsx',
  'screens/QuotasScreen.tsx',
  'screens/PrsScreen.tsx',
  'components/PrCiPipeline.tsx',
  'components/QuotasPanel.tsx',
  'state/quotaBlock.ts',
  'city/City.tsx',
  'city/Minimap.tsx',
  'city/BuildingMesh.tsx',
  'components/LanguageBar.tsx',
  'plan/BuildingPlan.tsx',
  'plan/Constellation.tsx',
  'components/CommandPalette.tsx',
  'screens/TasksScreen.tsx',
  'components/TaskList.tsx',
  'components/TaskCard.tsx',
  'components/TaskDrawer.tsx',
  'state/quotaBlock.ts',
  'components/DiffView.tsx',
  'components/PrCreateModal.tsx',
  'components/ArenaView.tsx',
  'components/WorktreeTerminal.tsx',
  'components/Terminal.tsx',
  'components/PermissionPrompt.tsx',
  'components/MarkdownView.tsx',
  'screens/WorktreesScreen.tsx',
  'screens/WorkflowsScreen.tsx',
  'screens/CanvasScreen.tsx',
  'components/StepFields.tsx',
  'components/FlowSettings.tsx',
  'state/flowDraft.ts',
  'state/flowNotes.ts',
  'components/DoctorModal.tsx',
  'components/WeeklyReport.tsx',
  'screens/AchievementsScreen.tsx',
  'state/gameLabels.ts',
  'screens/ContextScreen.tsx',
  'screens/SettingsScreen.tsx',
  'components/PromptsTab.tsx',
  'components/RulesTab.tsx',
  'components/LibraryParts.tsx',
  'components/PromptPicker.tsx',
  'components/RuleChipsPicker.tsx',
  'components/CodeGraphCard.tsx',
  'TrayView.tsx',
  'QuickCaptureView.tsx',
  'App.tsx',
];

const ACCENT = /(['"`])(?:(?!\1).)*[áéíóúñÁÉÍÓÚÑ¿¡«»](?:(?!\1).)*\1/;
const INLINE_TEXT = />\s*([^<>{}]*[A-Za-zÀ-ÿ]{2,}[^<>{}]*)\s*</;
const LONE_TEXT = /^\s*[A-Za-zÀ-ÿ¿¡][^;{}()=<>]*$/;
const ATTR = /\b(?:title|placeholder|aria-label|label|hint|alt)=(?:"([^"]*)"|\{'([^']*)'\}|\{`([^`]*)`\})/;
const JSX_TAG = /<[A-Za-z]|<\//;
/** Replaces balanced {...} expressions (innermost first) with a space. */
const stripExprs = (s) => {
  let prev;
  do {
    prev = s;
    s = s.replace(/\{[^{}]*\}/g, ' ');
  } while (s !== prev);
  return s;
};
/** True when a literal has two letters in a row outside ${...}. */
const hasWords = (s) => /[A-Za-zÀ-ÿ]{2}/.test(s.replace(/\$\{[^}]*\}/g, ' '));
const COMMENT = /^\s*(\/\/|\/\*|\*)/;
const CODE_WORDS = /^\s*(return|const|let|if|else|import|export|case|default|break|type|interface)\b/;

export function scan(source, isTsx) {
  const hits = [];
  const lines = source.split('\n');
  lines.forEach((raw, i) => {
    if (raw.includes('i18n-ignore') || lines[i - 1]?.includes('i18n-ignore') || COMMENT.test(raw)) return;
    const line = raw.replace(/\/\/.*$/, '');
    if (ACCENT.test(line)) return void hits.push({ line: i + 1, rule: 'accent', text: line.trim() });
    if (!isTsx) return;
    const inline = INLINE_TEXT.exec(stripExprs(line));
    if (inline && (JSX_TAG.test(line) || !/[&|?:]/.test(inline[1]))) return void hits.push({ line: i + 1, rule: 'jsx-text', text: inline[1].trim() });
    const attr = ATTR.exec(line);
    if (attr && hasWords(attr[1] ?? attr[2] ?? attr[3] ?? '')) return void hits.push({ line: i + 1, rule: 'attr', text: line.trim() });
    if (LONE_TEXT.test(line) && !CODE_WORDS.test(line) && /[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ]/.test(line))
      hits.push({ line: i + 1, rule: 'jsx-text', text: line.trim() });
  });
  return hits;
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'i18n') yield* files(p);
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) yield p;
  }
}

function main() {
  const strict = process.argv.includes('--strict');
  let total = 0;
  let failed = false;
  for (const file of files(SRC)) {
    const rel = relative(SRC, file);
    const hits = scan(readFileSync(file, 'utf8'), file.endsWith('.tsx'));
    if (!hits.length) continue;
    total += hits.length;
    const migrated = MIGRATED.includes(rel);
    if (migrated || strict) failed = true;
    console.log(`${migrated ? '✗' : '·'} ${rel}: ${hits.length}`);
    if (migrated) for (const h of hits) console.log(`    ${h.line} [${h.rule}] ${h.text}`);
  }
  console.log(`check:i18n — ${total} untranslated text(s)${failed ? ' — FAILED' : ''}`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
