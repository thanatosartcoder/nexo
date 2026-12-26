import { msg, type Msg, type MsgCode } from '@hub/shared';
import { AGENT, type ReplyLanguage } from './agent-text';

/** Task complexity (SPEC §7.1): 1 = trivial … 5 = architecture / hard bugs. */
export interface Classification {
  level: number;
  /** Short labels: the LLM's (in the UI language) or the heuristic's, in English (`reasonMsgs[i].message`). */
  reasons: string[];
  /** Heuristic reasons as codes (`router.reason.*`), so the UI can show them in its language. */
  reasonMsgs?: Msg[];
  estimatedTokens: number;
  source: 'heuristic' | 'llm';
}

export interface HeuristicInput {
  title: string;
  description?: string;
  /** Modules considered critical (configurable), e.g. pagos, auth. */
  criticalModules?: string[];
  /** Module names that exist in the repo, to spot how many the task mentions. */
  knownModules?: string[];
}

export const DEFAULT_CRITICAL_MODULES = ['pagos', 'payments', 'billing', 'auth', 'seguridad', 'security'];

/** Typical tokens per level; refined later by real usage. */
export const TOKENS_BY_LEVEL: Record<number, number> = { 1: 20_000, 2: 45_000, 3: 90_000, 4: 180_000, 5: 350_000 };

const RULES: { level: number; re: RegExp; reason: MsgCode }[] = [
  { level: 1, re: /\b(renombr\w*|rename|typo|errata|comentari\w*|docs?|documentaci\w*|readme|formate\w*|lint\w*|ortograf\w*)\b/, reason: 'router.reason.minor' },
  { level: 2, re: /\b(tests?|pruebas?|spec|ajust\w*|estilos?|css|texto|copys?|traducci\w*|log(s|ging)?)\b/, reason: 'router.reason.scoped' },
  { level: 4, re: /\b(refactor\w*|migra\w*|arquitect\w*|rediseñ\w*|concurren\w*|rendimiento|performance|seguridad|security|race|intermitente|memory leak|fuga de memoria|escalab\w*)\b/, reason: 'router.reason.hard' },
  { level: 5, re: /\b(reescrib\w*|rewrite|desde cero|todo el (sistema|proyecto|monorepo)|arquitectura completa|multi-?servicio)\b/, reason: 'router.reason.system' },
];

const PATH_RE = /[\w.-]+\/[\w./-]+\.\w{1,5}/g;

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** Signals without an LLM: keywords, files and modules mentioned, critical modules, size. */
export function classifyHeuristic(input: HeuristicInput): Classification {
  const raw = [input.title, input.description].filter(Boolean).join('\n');
  const text = norm(raw);
  const reasons: Msg[] = [];

  let level = 3;
  const hits = RULES.filter((r) => r.re.test(text));
  if (hits.length) {
    // The highest-level signal wins: "migrar … y agregar tests" is a migration.
    const top = hits.reduce((a, b) => (b.level > a.level ? b : a));
    level = top.level;
    reasons.push(msg(top.reason));
  } else {
    reasons.push(msg('router.reason.regular'));
  }

  const critical = (input.criticalModules ?? DEFAULT_CRITICAL_MODULES).filter((m) => new RegExp(`\\b${norm(m)}\\b`).test(text));
  if (critical.length) {
    level += 1;
    reasons.push(msg('router.reason.critical', { modules: critical.join(', ') }));
  }

  const files = new Set(raw.match(PATH_RE) ?? []);
  const modules = (input.knownModules ?? []).filter((m) => new RegExp(`\\b${norm(m)}\\b`).test(text));
  if (files.size > 5 || modules.length > 2) {
    level += 1;
    reasons.push(files.size > 5 ? msg('router.reason.files', { count: files.size }) : msg('router.reason.modules', { count: modules.length }));
  }

  if (raw.length > 1_200) {
    level += 1;
    reasons.push(msg('router.reason.long'));
  }

  level = Math.max(1, Math.min(5, level));
  return { level, reasons: reasons.map((r) => r.message), reasonMsgs: reasons, estimatedTokens: TOKENS_BY_LEVEL[level]!, source: 'heuristic' };
}

export const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    level: { type: 'integer', minimum: 1, maximum: 5 },
    reasons: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 3 },
    estimatedTokens: { type: 'integer', minimum: 1000 },
  },
  required: ['level', 'reasons', 'estimatedTokens'],
} as const;

/** `replyLanguage` is the UI language: the reasons are labels the person sees. */
export function classifyPrompt(input: HeuristicInput, heuristic: Classification, replyLanguage: ReplyLanguage = 'es'): string {
  return [
    AGENT.classifyIntro,
    AGENT.classifyScale,
    AGENT.classifyHeuristic(heuristic.level, heuristic.reasons),
    AGENT.classifyReasons(replyLanguage),
    '',
    AGENT.classifyTask(input.title),
    input.description ? AGENT.classifyDetail(input.description) : '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/**
 * Validates an LLM answer; accepts the object itself or text containing it
 * (agy may wrap it in prose, see antigravity/NOTES.md). Returns undefined if unusable.
 */
export function parseClassification(answer: unknown): Classification | undefined {
  let obj = answer;
  if (typeof answer === 'string') {
    const matches = answer.match(/\{[^{}]*"level"[^{}]*\}/g);
    if (!matches) return undefined;
    try {
      obj = JSON.parse(matches.at(-1)!);
    } catch {
      return undefined;
    }
  }
  const o = obj as { level?: unknown; reasons?: unknown; estimatedTokens?: unknown };
  if (typeof o?.level !== 'number' || !Number.isFinite(o.level)) return undefined;
  const level = Math.max(1, Math.min(5, Math.round(o.level)));
  const reasons = Array.isArray(o.reasons)
    ? o.reasons.filter((r): r is string => typeof r === 'string').map(shortReason).filter(Boolean).slice(0, 3)
    : [];
  const est = typeof o.estimatedTokens === 'number' && o.estimatedTokens >= 1000 ? Math.round(o.estimatedTokens) : TOKENS_BY_LEVEL[level]!;
  return { level, reasons, estimatedTokens: est, source: 'llm' };
}

const REASON_MAX = 40;

/** Models still write sentences sometimes: keep a short tag (first clause, ≤ 40 chars, cut on a word). */
export function shortReason(text: string): string {
  let r = text.trim().split(/[.;:\n]|,\s|\s[—–-]\s|\s\(/)[0]!.trim();
  if (r.length > REASON_MAX) {
    const cut = r.slice(0, REASON_MAX + 1);
    const space = cut.lastIndexOf(' ');
    r = `${cut.slice(0, space > 15 ? space : REASON_MAX).trimEnd()}…`;
  }
  return r ? r[0]!.toLowerCase() + r.slice(1) : r;
}
