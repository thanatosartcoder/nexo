/**
 * Turns the raw run output into steps a person can follow ("Reads 7 files"). Only for display: the core keeps the raw
 * lines, which the next agent reads and "Show details" prints. Reads what `toolLine` and both `RUN_LINES` write, and
 * the Spanish lines of runs saved before Phase 18.
 */

export type Phrase =
  | 'start' | 'done' | 'doneErrors' | 'error'
  | 'read' | 'search' | 'edit' | 'write' | 'plan' | 'helper' | 'web'
  | 'command' | 'runTests' | 'check' | 'build' | 'install' | 'gitLook' | 'git' | 'github'
  | 'pageOpen' | 'pageBack' | 'pageLook' | 'pageFind' | 'pageClick' | 'pageType' | 'pageWait' | 'pageSize' | 'pageLogs' | 'pageShot' | 'pageOther'
  | 'projectNotes' | 'memorySearch' | 'handoffRead' | 'handoffWrite' | 'decision' | 'stepResult' | 'testReport' | 'tool'
  | 'denied' | 'deniedChained' | 'deniedNotListed' | 'failed' | 'commandFailed' | 'continuing'
  | 'waiting' | 'approved' | 'approvedAlways'
  | 'tests' | 'testsPassed' | 'testsFailed';

export type ActivityItem =
  | { kind: 'text'; text: string }
  | { kind: 'step'; phrase: Phrase; detail?: string; count?: number; add?: number; del?: number };
type Step = Extract<ActivityItem, { kind: 'step' }>;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;
const FILES_SHOWN = 3;

/** Internal steps that tell the person nothing. */
const HIDDEN = new Set(['toolsearch', 'manage_task']);

const TOOLS: Record<string, Phrase> = {
  read: 'read', read_file: 'read', view: 'read', ls: 'read', list: 'read', list_directory: 'read', view_file: 'read',
  glob: 'search', grep: 'search', search: 'search', find: 'search', grep_search: 'search', codebase_search: 'search',
  websearch: 'web', webfetch: 'web', fetch: 'web',
  edit: 'edit', multiedit: 'edit', str_replace: 'edit', replace: 'edit', apply_patch: 'edit', patch: 'edit', edit_file: 'edit', notebookedit: 'edit',
  write: 'write', create: 'write', write_file: 'write', write_to_file: 'write',
  bash: 'command', shell: 'command', run_shell_command: 'command', run_command: 'command', exec: 'command', execute: 'command',
  todowrite: 'plan', update_steps: 'plan', task: 'helper', agent: 'helper',
  get_project_context: 'projectNotes', search_memory: 'memorySearch', get_handoff: 'handoffRead', write_handoff: 'handoffWrite',
  save_decision: 'decision', report_step_result: 'stepResult', write_browser_report: 'testReport',
  browser_navigate: 'pageOpen', browser_navigate_back: 'pageBack', browser_snapshot: 'pageLook', browser_find: 'pageFind',
  browser_click: 'pageClick', browser_hover: 'pageClick', browser_type: 'pageType', browser_fill_form: 'pageType',
  browser_select_option: 'pageType', browser_press_key: 'pageType', browser_wait_for: 'pageWait', browser_resize: 'pageSize',
  browser_console_messages: 'pageLogs', browser_network_requests: 'pageLogs', browser_take_screenshot: 'pageShot',
  browser_tabs: 'pageOther', browser_handle_dialog: 'pageOther',
};
/** Phrases that say it all: their raw argument is an internal reference, or text typed in a form. */
const DETAIL = new Set<Phrase>(['read', 'search', 'web', 'edit', 'write', 'plan', 'helper', 'pageOpen', 'command', 'memorySearch']);

const GIT_LOOK = /^git (status|diff|log|show|rev-parse|blame|ls-files|merge-base|branch( (--show-current|--list|-a|-v+))?$)/;
const COMMANDS: [RegExp, Phrase][] = [
  [GIT_LOOK, 'gitLook'],
  [/^git\b/, 'git'],
  [/^gh \S+ (view|list|checks|diff|status)\b/, 'github'],
  [/^(\S*\/)?(pest|phpunit|vitest|jest|pytest)\b|^playwright test\b|^(npm|pnpm|yarn) (run )?test\b|^(cargo|go) test\b|^php artisan test\b/, 'runTests'],
  [/^(\S*\/)?(pint|phpstan|eslint|prettier|tsc)\b|^(npm|pnpm|yarn) (run )?(lint|typecheck|check\S*)\b/, 'check'],
  [/^(npm|pnpm|yarn) (run )?build\b|^cargo build\b/, 'build'],
  [/^(npm|pnpm|yarn|composer) (install|ci|i)\b/, 'install'],
  [/^(rg|grep|egrep|find)\b/, 'search'],
  [/^(ls|cat|head|tail|wc|tree|pwd|sed -n)\b/, 'read'],
];
const FILTER = /^(cd|head|tail|wc|sort|uniq|echo)\b/;

/** What a shell command is for. One that may change something, or can't be told apart, is just "a command". */
export function commandPhrase(command: string): Phrase {
  const bare = command.replace(/\s*\d?>(&\d|\s*\/dev\/null)/g, '');
  // Quoted text is not syntax, except that double quotes still run $( ) and backticks.
  const plain = bare.replace(/'[^']*'/g, 'Q').replace(/"(?:[^"\\]|\\.)*"/g, (q) => (/\$\(|`/.test(q) ? q : 'Q'));
  if (/[>`\n⏎]|\$\(|<\(|(^|[^&])&([^&]|$)|\s-(delete|exec\w*|ok\w*|fprint\w*)\b|\bsed\b.*\s(-\w*i|--in-place)|\s--(fix|write|output)\b/.test(plain)) return 'command';
  const parts = plain
    .split(/&&|\|\||[;|]/)
    .map((p) => p.trim().replace(/^(env\s+)?(\w+=\S*\s+)+/, '').replace(/^php\s+(-d\s+\S+\s+)*(?=vendor\/)/, '').replace(/^(npx|pnpm exec|bunx)\s+/, ''))
    .filter(Boolean);
  const main = parts.length > 1 ? parts.filter((p) => !FILTER.test(p)) : parts;
  const phrases = new Set((main.length ? main : parts).map((p) => COMMANDS.find(([re]) => re.test(p))?.[1] ?? 'command'));
  return phrases.size === 1 ? [...phrases][0]! : 'command';
}

const step = (phrase: Phrase, detail?: string, more?: Partial<Step>): Step => ({ kind: 'step', phrase, ...(detail ? { detail } : {}), ...more });

/** Lines Nexo writes with no colour. Each comes as a chunk of its own, so the agent's prose can't be taken for one midway. */
function statusLine(text: string): Step | undefined {
  const first = text.split('\n')[0]!;
  let m: RegExpExecArray | null;
  if ((m = /^✖ (?:permission denied|permiso denegado) \(/.exec(text))) {
    const chained = /: (chaining,|no se permite encadenar)/.exec(text);
    const listed = /: (command is not in the allowed list|command outside the allowed list|comando no está en la lista permitida)/.exec(text);
    const end = (chained ?? listed)?.index ?? text.lastIndexOf('): ') + 1;
    const what = text.slice(m[0].length, end > 0 ? end : undefined).replace(/\)$/, '');
    return step(chained ? 'deniedChained' : listed ? 'deniedNotListed' : 'denied', what);
  }
  if ((m = /^✖ (?:tool failed|herramienta falló): (.*)$/.exec(first))) {
    if (/^Permission for this tool use was denied|requires approval/.test(m[1]!)) return step('denied');
    if (/^Exit code \d+/.test(m[1]!)) return step('commandFailed');
    return step('failed', m[1]!.replace(/^#+ /, ''));
  }
  if ((m = /^⏸ (?:waiting for your approval to run|esperando tu aprobación para ejecutar): ([\s\S]*)$/.exec(text))) return step('waiting', m[1]);
  if ((m = /^✓ (?:permission approved|permiso aprobado) \((always|siempre)?/.exec(first))) return step(m[1] ? 'approvedAlways' : 'approved');
  if (/^↻ (the agent stopped after|el agente se detuvo)/.test(first)) return step('continuing');
  if ((m = /^▸ (?:Running tests|Ejecutando tests): (.*)$/.exec(first))) return step('tests', m[1]);
  return undefined;
}

function toolStep(line: string): Step | 'hidden' | undefined {
  let m: RegExpExecArray | null;
  if ((m = /^● (.+?) · (?:session|sesión) /.exec(line))) return step('start', m[1]);
  if (/^✓ (done|terminado)$/.test(line)) return step('done');
  if (/^✖ (finished with errors|terminado con errores)$/.test(line)) return step('doneErrors');
  if ((m = /^✖ (?:Tests failed|Tests en rojo) \((.+)\)$/.exec(line))) return step('testsFailed', m[1]);
  if ((m = /^✔ (?:Tests passed|Tests en verde) \((.+)\)$/.exec(line))) return step('testsPassed', m[1]);
  if ((m = /^✖ (.+)$/.exec(line))) return step('error', m[1]);
  if ((m = /^\$ (.+)$/.exec(line))) return /^\w+$/.test(m[1]!) && TOOLS[m[1]!.toLowerCase()] === 'command' ? step('command') : step(commandPhrase(m[1]!), m[1]);
  if (!(m = /^[▸◦✎☐◆] (.+?)(?: {2}(.*))?$/.exec(line))) return undefined;
  const [, label, detail] = m;
  const [, server, own] = /^(?:mcp__)?(.+?)(?:__| · )(.+)$/.exec(label!) ?? [];
  const name = (own ?? label!).replace(/^browser_browser_/, 'browser_');
  const key = name.toLowerCase();
  if (HIDDEN.has(key)) return 'hidden';
  const phrase = Object.hasOwn(TOOLS, key) ? TOOLS[key]! : undefined;
  if (!phrase) return step('tool', `${name.replaceAll('_', ' ')}${server ? ` · ${server}` : ''}`);
  if (phrase === 'edit' || phrase === 'write') {
    const c = /^(.*?)(?:^| {2})\+(\d+) −(\d+)$/.exec(detail ?? '');
    return c ? step(phrase, c[1], { add: Number(c[2]), del: Number(c[3]) }) : step(phrase, detail);
  }
  return step(phrase, DETAIL.has(phrase) ? detail : undefined);
}

function add(items: ActivityItem[], next: ActivityItem): void {
  const last = items.at(-1);
  if (next.kind === 'text') {
    if (last?.kind === 'text') items[items.length - 1] = { kind: 'text', text: last.text + next.text };
    else if (next.text.trim()) items.push(next);
    return;
  }
  if (last?.kind === 'step') {
    // A denied tool also reports that it failed: once is enough.
    if (next.phrase === 'failed' && last.phrase.startsWith('denied') && last.detail?.split('\n')[0] === next.detail) return;
    // The call itself says nothing the refusal or the question doesn't.
    if (last.phrase === 'command' && !last.detail && !last.count && (next.phrase.startsWith('denied') || next.phrase === 'waiting')) items.pop();
    const files = next.phrase === 'read' && !commandLike(next) && !commandLike(last);
    if (last.phrase === next.phrase && (files || (!last.detail && !next.detail))) {
      const count = (last.count ?? 1) + 1;
      const detail = next.detail && count <= FILES_SHOWN ? [last.detail, next.detail].filter(Boolean).join(', ') : last.detail;
      items[items.length - 1] = { ...last, count, ...(detail ? { detail } : {}) };
      return;
    }
  }
  items.push(next);
}
/** `cat x` reads too, but its detail is a command, not a file name to list. */
const commandLike = (s: Step) => !!s.detail && commandPhrase(s.detail) === 'read';

/** Adds `chunks` to `before` (left untouched) and returns all the steps. */
export function readActivity(chunks: readonly string[], before: readonly ActivityItem[] = []): ActivityItem[] {
  const items = [...before];
  for (const chunk of chunks) {
    const plain = chunk.replace(ANSI, '');
    const status = statusLine(plain.trim());
    if (status) {
      add(items, status);
      continue;
    }
    // Tool lines always carry colour; the agent's own text never does.
    const tool = chunk.includes('\x1b[') ? toolStep(plain.trim().split('\n')[0]!) : undefined;
    if (tool === 'hidden') continue;
    add(items, tool ?? { kind: 'text', text: plain });
  }
  return items;
}
