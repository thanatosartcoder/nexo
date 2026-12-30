/**
 * Turns the raw run output into steps a person can follow ("Reads 7 files"). Only for display: the core keeps the raw
 * lines, which the next agent reads and "Show details" prints. Reads what `toolLine` and both `RUN_LINES` write, and
 * the Spanish lines of runs saved before Phase 18.
 */

import type { RunningCommand } from '@hub/shared';

export type Phrase =
  | 'start' | 'done' | 'doneErrors' | 'error'
  | 'read' | 'folder' | 'search' | 'edit' | 'write' | 'plan' | 'helper' | 'web'
  | 'command' | 'runTests' | 'check' | 'build' | 'install' | 'gitLook' | 'commit' | 'git' | 'github'
  | 'pageOpen' | 'pageBack' | 'pageLook' | 'pageFind' | 'pageClick' | 'pageType' | 'pageWait' | 'pageSize' | 'pageLogs' | 'pageShot' | 'pageOther'
  | 'projectNotes' | 'memorySearch' | 'handoffRead' | 'handoffWrite' | 'decision' | 'stepResult' | 'testReport' | 'publishDraft' | 'tool'
  | 'denied' | 'deniedChained' | 'deniedNotListed' | 'failed' | 'commandFailed' | 'continuing'
  | 'tests' | 'testsPassed' | 'testsFailed';

export type ActivityItem =
  | { kind: 'text'; text: string }
  | {
      kind: 'step';
      phrase: Phrase;
      /** What it is about, when it is neither a command nor files. */
      detail?: string;
      /** The exact command line. */
      command?: string;
      /** Files read or changed, each once. Old Gemini runs did not save names, so there can be fewer than `count`. */
      files?: FileRef[];
      count?: number;
      permission?: 'waiting' | 'once' | 'always';
      failed?: true;
      /** The exact reason or message Nexo or the tool gave. */
      note?: string;
    };
export type FileRef = { path: string; add?: number; del?: number };
export type Step = Extract<ActivityItem, { kind: 'step' }>;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;
/** How far back the command of a permission or a failure can be: agents launch several tools at once. */
const LOOK_BACK = 40;

/** Internal steps that tell the person nothing. */
const HIDDEN = new Set(['toolsearch', 'manage_task']);

const TOOLS: Record<string, Phrase> = {
  read: 'read', read_file: 'read', view: 'read', ls: 'folder', list: 'folder', list_directory: 'folder', list_dir: 'folder', view_file: 'read',
  glob: 'search', grep: 'search', search: 'search', find: 'search', grep_search: 'search', codebase_search: 'search',
  websearch: 'web', webfetch: 'web', fetch: 'web',
  edit: 'edit', multiedit: 'edit', str_replace: 'edit', replace: 'edit', apply_patch: 'edit', patch: 'edit', edit_file: 'edit', notebookedit: 'edit',
  write: 'write', create: 'write', write_file: 'write', write_to_file: 'write',
  bash: 'command', shell: 'command', run_shell_command: 'command', run_command: 'command', exec: 'command', execute: 'command',
  todowrite: 'plan', update_steps: 'plan', task: 'helper', agent: 'helper',
  get_project_context: 'projectNotes', search_memory: 'memorySearch', get_handoff: 'handoffRead', write_handoff: 'handoffWrite',
  save_decision: 'decision', report_step_result: 'stepResult', write_browser_report: 'testReport', write_publish_draft: 'publishDraft',
  browser_navigate: 'pageOpen', browser_navigate_back: 'pageBack', browser_snapshot: 'pageLook', browser_find: 'pageFind',
  browser_click: 'pageClick', browser_hover: 'pageClick', browser_type: 'pageType', browser_fill_form: 'pageType',
  browser_select_option: 'pageType', browser_press_key: 'pageType', browser_wait_for: 'pageWait', browser_resize: 'pageSize',
  browser_console_messages: 'pageLogs', browser_network_requests: 'pageLogs', browser_take_screenshot: 'pageShot',
  browser_tabs: 'pageOther', browser_handle_dialog: 'pageOther',
};
/** Phrases whose raw argument helps. In the rest it is an internal reference, or text typed in a form. */
const DETAIL = new Set<Phrase>(['folder', 'search', 'web', 'plan', 'helper', 'pageOpen', 'memorySearch']);

/** Phrases about files, grouped when they come in a row. */
const FILES = new Set<Phrase>(['read', 'edit', 'write']);

const GIT_LOOK = /^git (status|diff|log|show|rev-parse|blame|ls-files|merge-base|branch( (--show-current|--list|-a|-v+))?$)/;
const COMMANDS: [RegExp, Phrase][] = [
  [GIT_LOOK, 'gitLook'],
  [/^git commit\b/, 'commit'],
  [/^git\b/, 'git'],
  [/^gh \S+ (view|list|checks|diff|status)\b/, 'github'],
  [/^(\S*\/)?(pest|phpunit|vitest|jest|pytest)\b|^playwright test\b|^(npm|pnpm|yarn) (run )?test\b|^(cargo|go) test\b|^php artisan test\b/, 'runTests'],
  [/^(\S*\/)?(pint|phpstan|eslint|prettier|tsc)\b|^(npm|pnpm|yarn) (run )?(lint|typecheck|check\S*)\b/, 'check'],
  [/^(npm|pnpm|yarn) (run )?build\b|^cargo build\b/, 'build'],
  [/^(npm|pnpm|yarn|composer) (install|ci|i)\b/, 'install'],
  [/^(rg|grep|egrep|find)\b/, 'search'],
  [/^(ls|tree|pwd)\b/, 'folder'],
  [/^(cat|head|tail|wc|sed -n)\b/, 'read'],
];
const FILTER = /^(cd|head|tail|wc|sort|uniq|echo)\b/;

/** What a shell command is for. One that may change something, or can't be told apart, is just "a command". */
export function commandPhrase(command: string): Phrase {
  const bare = command.replace(/\s*\d?>(&\d|\s*\/dev\/null)/g, '');
  // Quoted text is not syntax, except that double quotes still run $( ) and backticks.
  const plain = bare.replace(/'[^']*'/g, 'Q').replace(/"(?:[^"\\]|\\.)*("|…$)/g, (q) => (/\$\(|`/.test(q) ? q : 'Q'));
  if (/[>`\n⏎]|\$\(|<\(|(^|[^&])&([^&]|$)|\s-(delete|exec\w*|ok\w*|fprint\w*)\b|\bsed\b.*\s(-\w*i|--in-place)|\s--(fix|write|output)\b/.test(plain)) return 'command';
  const parts = plain
    .split(/&&|\|\||[;|]/)
    .map((p) => p.trim().replace(/^(env\s+)?(\w+=\S*\s+)+/, '').replace(/^php\s+(-d\s+\S+\s+)*(?=vendor\/)/, '').replace(/^(npx|pnpm exec|bunx)\s+/, ''))
    .filter(Boolean);
  const main = parts.length > 1 ? parts.filter((p) => !FILTER.test(p)) : parts;
  const phrases = new Set((main.length ? main : parts).map((p) => COMMANDS.find(([re]) => re.test(p))?.[1] ?? 'command'));
  return phrases.size === 1 ? [...phrases][0]! : 'command';
}

const step = (phrase: Phrase, more: Partial<Step> = {}): Step => ({ kind: 'step', phrase, ...more });

/** A line Nexo writes about a command or tool it already announced. */
type Status =
  | { is: 'step'; step: Step }
  | { is: 'waiting' | 'once' | 'always'; command: string }
  | { is: 'denied'; phrase: Phrase; what: string; note: string }
  | { is: 'failed'; what: string; note?: string };

/** Lines Nexo writes with no colour. Each comes as a chunk of its own, so the agent's prose can't be taken for one midway. */
function statusLine(text: string): Status | undefined {
  const first = text.split('\n')[0]!;
  let m: RegExpExecArray | null;
  if ((m = /^✖ (?:permission denied|permiso denegado) \(/.exec(text))) {
    const chained = /\): (chaining,|no se permite encadenar)/.exec(text);
    const listed = /\): (command is not in the allowed list|command outside the allowed list|comando no está en la lista permitida)/.exec(text);
    const end = (chained ?? listed)?.index ?? text.lastIndexOf('): ');
    const phrase = chained ? 'deniedChained' : listed ? 'deniedNotListed' : 'denied';
    return { is: 'denied', phrase, what: text.slice(m[0].length, end < 0 ? undefined : end), note: end < 0 ? '' : text.slice(end + 3) };
  }
  if ((m = /^✖ (?:tool failed|herramienta falló): ([\s\S]*)$/.exec(text))) {
    const said = m[1]!;
    if (/^Permission for this tool use was denied|^[^\n]*requires approval/.test(said)) return { is: 'step', step: step('denied', { note: said }) };
    if (/^Exit code \d+/.test(said)) return { is: 'step', step: step('commandFailed', { note: said }) };
    return { is: 'failed', what: said.split('\n')[0]!.replace(/^#+ /, ''), ...(said.includes('\n') ? { note: said } : {}) };
  }
  if ((m = /^⏸ (?:waiting for your approval to run|esperando tu aprobación para ejecutar): ([\s\S]*)$/.exec(text))) return { is: 'waiting', command: m[1]! };
  if ((m = /^✓ (?:permission approved|permiso aprobado) \((always|siempre)?[^)]*\): ([\s\S]*)$/.exec(text))) return { is: m[1] ? 'always' : 'once', command: m[2]! };
  if (/^↻ (the agent stopped after|el agente se detuvo)/.test(first)) return { is: 'step', step: step('continuing') };
  if ((m = /^▸ (?:Running tests|Ejecutando tests): (.*)$/.exec(first))) return { is: 'step', step: step('tests', { command: m[1] }) };
  return undefined;
}

function toolStep(line: string): Step | 'hidden' | undefined {
  let m: RegExpExecArray | null;
  if ((m = /^● (.+?) · (?:session|sesión) /.exec(line))) return step('start', { detail: m[1] });
  if (/^✓ (done|terminado)$/.test(line)) return step('done');
  if (/^✖ (finished with errors|terminado con errores)$/.test(line)) return step('doneErrors');
  if ((m = /^✖ (?:Tests failed|Tests en rojo) \((.+)\)$/.exec(line))) return step('testsFailed', { detail: m[1] });
  if ((m = /^✔ (?:Tests passed|Tests en verde) \((.+)\)$/.exec(line))) return step('testsPassed', { detail: m[1] });
  if ((m = /^✖ (.+)$/.exec(line))) return step('error', { detail: m[1] });
  if ((m = /^\$ (.+)$/.exec(line))) {
    // Without its input, the line only has the tool's own name.
    return /^\w+$/.test(m[1]!) && TOOLS[m[1]!.toLowerCase()] === 'command' ? step('command') : step(commandPhrase(m[1]!), { command: m[1] });
  }
  if (!(m = /^[▸◦✎☐◆] (.+?)(?: {2}(.*))?$/.exec(line))) return undefined;
  const [, label, detail] = m;
  const [, server, own] = /^(?:mcp__)?(.+?)(?:__| · )(.+)$/.exec(label!) ?? [];
  const name = (own ?? label!).replace(/^browser_browser_/, 'browser_');
  const key = name.toLowerCase();
  if (HIDDEN.has(key)) return 'hidden';
  const phrase = Object.hasOwn(TOOLS, key) ? TOOLS[key]! : undefined;
  if (!phrase) return step('tool', { detail: `${name.replaceAll('_', ' ')}${server ? ` · ${server}` : ''}` });
  if (FILES.has(phrase)) {
    const c = /^(.*?)(?:^| {2})\+(\d+) −(\d+)$/.exec(detail ?? '');
    const path = c ? c[1] : detail;
    return step(phrase, path ? { files: [c ? { path, add: Number(c[2]), del: Number(c[3]) } : { path }] } : {});
  }
  return step(phrase, detail && DETAIL.has(phrase) ? { detail } : {});
}

/** One of the two may have been cut when it was saved, or carry the agent's own title ("Run npm test"). */
function sameCommand(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => s.replace(/^Run /, '').replace(/\s*\n\s*/g, ' ⏎ ').trim()) as [string, string];
  const cut = (s: string, whole: string) => s.endsWith('…') && whole.startsWith(s.slice(0, -1));
  return x === y || cut(x, y) || cut(y, x);
}

function findStep(items: ActivityItem[], ok: (s: Step) => boolean): number {
  for (let i = items.length - 1; i >= Math.max(0, items.length - LOOK_BACK); i--) {
    const item = items[i]!;
    if (item.kind === 'step' && ok(item)) return i;
  }
  return -1;
}

/** Old runs announce "run_command" with nothing else: the line that names the command takes its place. */
function dropBareCommand(items: ActivityItem[]): void {
  const last = items.at(-1);
  if (last?.kind !== 'step' || last.phrase !== 'command' || last.command) return;
  if ((last.count ?? 1) > 1) items[items.length - 1] = { ...last, count: last.count! - 1 };
  else items.pop();
}

const cleanTitle = (s: string) => s.replace(/^Run /, '');

function addStatus(items: ActivityItem[], status: Status): void {
  if (status.is === 'step') return add(items, status.step);
  if (status.is === 'failed') {
    const { what, note } = status;
    // A denied tool also reports that it failed: once is enough.
    if (findStep(items, (s) => s.phrase.startsWith('denied') && sameCommand(s.command ?? s.detail ?? '', what)) >= 0) return;
    const at = findStep(items, (s) => !!s.command && !s.failed && sameCommand(s.command, what));
    if (at < 0) return add(items, step('failed', { detail: what, ...(note ? { note } : {}) }));
    items[at] = { ...(items[at] as Step), failed: true, ...(note ? { note } : {}) };
    return;
  }
  const command = status.is === 'denied' ? cleanTitle(status.what) : status.command;
  const asked = status.is === 'once' || status.is === 'always';
  const at = findStep(items, (s) => !!s.command && !s.failed && !s.phrase.startsWith('denied') && (asked || status.is === 'denied' ? s.permission === 'waiting' || !s.permission : !s.permission) && sameCommand(s.command, command));
  if (at < 0) dropBareCommand(items);
  if (status.is === 'denied') {
    const named = at >= 0 || status.phrase !== 'denied' ? { command } : { detail: command };
    const denied = step(status.phrase, { ...named, ...(status.note ? { note: status.note } : {}) });
    if (at >= 0) items[at] = denied;
    else add(items, denied);
    return;
  }
  const before = at >= 0 ? (items[at] as Step) : step(commandPhrase(command));
  const next: Step = { ...before, command, permission: status.is };
  if (at >= 0) items[at] = next;
  else add(items, next);
}

function joinFiles(a: FileRef[] = [], b: FileRef[] = []): FileRef[] {
  const out = [...a];
  for (const f of b) {
    const i = out.findIndex((o) => o.path === f.path);
    if (i < 0) out.push(f);
    else if (f.add !== undefined) out[i] = { path: f.path, add: (out[i]!.add ?? 0) + f.add, del: (out[i]!.del ?? 0) + (f.del ?? 0) };
  }
  return out;
}

const bare = (s: Step) => !s.command && !s.detail && !s.note;

function add(items: ActivityItem[], next: ActivityItem): void {
  const last = items.at(-1);
  if (next.kind === 'text') {
    if (last?.kind === 'text') items[items.length - 1] = { kind: 'text', text: last.text + next.text };
    else if (next.text.trim()) items.push(next);
    return;
  }
  if (last?.kind === 'step' && last.phrase === next.phrase && bare(last) && bare(next)) {
    const files = joinFiles(last.files, next.files);
    // The same file again is not one more file.
    const again = next.files && files.length === (last.files?.length ?? 0);
    items[items.length - 1] = { ...last, count: (last.count ?? 1) + (again ? 0 : 1), ...(files.length ? { files } : {}) };
    return;
  }
  items.push(next);
}

export const isChange = (i: ActivityItem): boolean => i.kind === 'step' && (i.phrase === 'edit' || i.phrase === 'write');
const isDenied = (s: Step) => s.phrase.startsWith('denied');
const FAILURES = new Set<Phrase>(['failed', 'commandFailed', 'testsFailed', 'error']);
const isFailure = (s: Step) => !!s.failed || FAILURES.has(s.phrase);
export const isProblem = (i: ActivityItem): boolean => i.kind === 'step' && (isDenied(i) || isFailure(i) || i.phrase === 'doneErrors');

export type Summary = { read: number; edited: number; commands: number; denied: number; failed: number };

/** Files count once however many times they were touched. */
export function summarize(items: readonly ActivityItem[]): Summary {
  const read = new Set<string>();
  const edited = new Set<string>();
  const sum: Summary = { read: 0, edited: 0, commands: 0, denied: 0, failed: 0 };
  for (const i of items) {
    if (i.kind === 'text') continue;
    if (isDenied(i)) sum.denied += i.count ?? 1;
    else if (i.command || i.phrase === 'command') sum.commands += i.count ?? 1;
    else if (FILES.has(i.phrase)) {
      const [seen, key] = i.phrase === 'read' ? ([read, 'read'] as const) : ([edited, 'edited'] as const);
      for (const f of i.files ?? []) seen.add(f.path);
      sum[key] += (i.count ?? 1) - (i.files?.length ?? 0);
    }
    if (isFailure(i)) sum.failed += i.count ?? 1;
  }
  sum.read += read.size;
  sum.edited += edited.size;
  return sum;
}

/** Which steps are running now: the latest one with each command, and since when. */
export function runningSteps(items: readonly ActivityItem[], running: readonly RunningCommand[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const { command, startedAt } of running) {
    for (let i = items.length - 1; i >= 0; i--) {
      const s = items[i]!;
      if (s.kind !== 'step' || !s.command || out.has(i) || isProblem(s) || !sameCommand(s.command, command)) continue;
      // While it waits for the person nothing runs.
      if (s.permission !== 'waiting') out.set(i, startedAt);
      break;
    }
  }
  return out;
}

/** Adds `chunks` to `before` (left untouched) and returns all the steps. */
export function readActivity(chunks: readonly string[], before: readonly ActivityItem[] = []): ActivityItem[] {
  const items = [...before];
  for (const chunk of chunks) {
    const plain = chunk.replace(ANSI, '');
    const status = statusLine(plain.trim());
    if (status) {
      addStatus(items, status);
      continue;
    }
    // Tool lines always carry colour; the agent's own text never does.
    const tool = chunk.includes('\x1b[') ? toolStep(plain.trim().split('\n')[0]!) : undefined;
    if (tool === 'hidden') continue;
    add(items, tool ?? { kind: 'text', text: plain });
  }
  return items;
}
