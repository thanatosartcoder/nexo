import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DEFAULT_ALLOWED_COMMANDS, commandVerdict, suggestCommandPrefix } from '@hub/adapters';

const DOC_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md', 'docs/WORKFLOW.md', 'CONTRIBUTING.md'];
const MAX_DOC_CHARS = 5500;

export interface RepoFlowContext {
  sources: string[];
  promptDescription: string;
  suggestedCommands: string[];
  repoName: string;
}

/** Extracts candidate safe command prefixes from markdown code blocks and package/composer scripts. */
function extractCandidateCommands(repoPath: string, docText: string): string[] {
  const found = new Set<string>();

  // 1. package.json scripts
  const pkgPath = join(repoPath, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      const runner = existsSync(join(repoPath, 'pnpm-lock.yaml'))
        ? 'pnpm'
        : existsSync(join(repoPath, 'yarn.lock'))
          ? 'yarn'
          : existsSync(join(repoPath, 'bun.lockb')) || existsSync(join(repoPath, 'bun.lock'))
            ? 'bun'
            : 'npm';
      for (const name of Object.keys(pkg.scripts ?? {})) {
        if (/^(test|lint|typecheck|check|format:check|validate|preflight|build)(:|$)/i.test(name)) {
          found.add(runner === 'npm' ? `npm run ${name}` : `${runner} ${name}`);
        }
      }
    } catch {
      // ignore malformed package.json
    }
  }

  // 2. composer.json scripts
  const compPath = join(repoPath, 'composer.json');
  if (existsSync(compPath)) {
    try {
      const comp = JSON.parse(readFileSync(compPath, 'utf8')) as { scripts?: Record<string, unknown> };
      for (const name of Object.keys(comp.scripts ?? {})) {
        if (/^(test|lint|stan|phpstan|pint|cs|check|analyse|analyze|preflight|ci)(:|-|$)/i.test(name)) {
          found.add(`composer ${name}`);
        }
      }
    } catch {
      // ignore malformed composer.json
    }
  }

  // 3. Commands mentioned inside CLAUDE.md / AGENTS.md inline code or fenced blocks
  const cmdRe =
    /\b((?:pnpm|npm|yarn|bun|composer|cargo|go|pytest|python -m pytest|php artisan|vendor\/bin\/[\w-]+|git)\s+[A-Za-z0-9:._/-]+(?:\s+[A-Za-z0-9:._/-]+)?)/g;
  for (const m of docText.matchAll(cmdRe)) {
    const raw = m[1]!.trim();
    const prefix = suggestCommandPrefix(raw);
    if (!prefix) continue;
    // Validate against safety rules (no shell meta, no dangerous write/delete args).
    const check = commandVerdict(prefix, [prefix], repoPath);
    if (check.allow) found.add(prefix);
  }

  return [...found];
}

/**
 * Inspects CLAUDE.md, AGENTS.md, package.json and composer.json to build a focused
 * workflow generation prompt plus a list of safe commands not yet in `allowedCommands`.
 */
export function gatherRepoFlowContext(repoPath: string, currentAllowed: readonly string[] = DEFAULT_ALLOWED_COMMANDS): RepoFlowContext {
  const sources: string[] = [];
  const chunks: string[] = [];
  let remaining = MAX_DOC_CHARS;

  for (const rel of DOC_FILES) {
    if (remaining <= 200) break;
    const abs = join(repoPath, rel);
    if (!existsSync(abs)) continue;
    try {
      const raw = readFileSync(abs, 'utf8').trim();
      if (!raw) continue;
      sources.push(rel);
      const slice = raw.length > remaining ? `${raw.slice(0, remaining)}\n…(truncado)` : raw;
      chunks.push(`### ${rel}\n${slice}`);
      remaining -= slice.length;
    } catch {
      // unreadable file
    }
  }

  const docText = chunks.join('\n\n');
  const candidates = extractCandidateCommands(repoPath, docText);
  const existingSet = new Set(currentAllowed.map((c) => c.trim()));
  const suggestedCommands = candidates.filter((c) => !existingSet.has(c)).slice(0, 12);

  if (sources.length === 0 && candidates.length === 0) {
    throw new Error('No encontré CLAUDE.md, AGENTS.md ni scripts en package.json / composer.json en este repositorio.');
  }

  const repoName = basename(repoPath);
  const promptDescription = [
    `Diseña un flujo de trabajo para el repositorio «${repoName}» siguiendo exactamente las convenciones, pasos de verificación, tests y revisiones descritos en su documentación.`,
    sources.length ? `Archivos analizados: ${sources.join(', ')}.` : '',
    candidates.length ? `Comandos de verificación detectados: ${candidates.slice(0, 10).join(', ')}.` : '',
    docText ? `\nDocumentación del repositorio:\n${docText}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { sources, promptDescription, suggestedCommands, repoName };
}
