import { isAbsolute, relative } from 'node:path';
import { slashed } from '@hub/adapters';

/**
 * One styled line per agent tool call for the run output (ANSI colours, xterm palette): what the agent touched,
 * not just the tool's name. Edits show the file and a +added −removed line count; commands show the command;
 * reads and searches stay dim. English and raw like the rest of the run output (RUN_LINES).
 */

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const DIM = `${ESC}2m`;
const GREEN = `${ESC}32m`;
const RED = `${ESC}31m`;
const YELLOW = `${ESC}33m`;
const CYAN = `${ESC}36m`;
const BOLD = `${ESC}1m`;

const MAX = 140;
/** Commands and paths are what the person opens or copies from the console: cut only when absurdly long. */
const COMMAND_MAX = 600;
const PATH_MAX = 300;

type Input = Record<string, unknown>;

const EDIT = new Set(['edit', 'multiedit', 'str_replace', 'replace', 'apply_patch', 'patch', 'edit_file']);
const WRITE = new Set(['write', 'create', 'notebookedit', 'write_file', 'write_to_file']);
const SHELL = new Set(['bash', 'shell', 'run_shell_command', 'run_command', 'exec', 'execute']);
const READ = new Set(['read', 'read_file', 'view', 'ls', 'list', 'list_directory', 'glob', 'grep', 'search', 'find', 'websearch', 'webfetch', 'fetch']);

function str(input: Input, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return undefined;
}

/** Removes control characters so agent-supplied text cannot inject escape sequences. */
function clean(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\s*\n\s*/g, ' ⏎ ').trim();
}

function clip(s: string, max = MAX): string {
  const c = clean(s);
  return c.length > max ? `${c.slice(0, max - 1)}…` : c;
}

function lines(s: unknown): number {
  if (typeof s !== 'string' || s === '') return 0;
  return s.replace(/\n$/, '').split('\n').length;
}

function displayPath(p: string, cwd: string | undefined): string {
  if (cwd && isAbsolute(p)) {
    const rel = relative(cwd, p);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return slashed(rel);
  }
  return p;
}

function filePath(input: Input, cwd: string | undefined): string | undefined {
  const p = str(input, 'file_path', 'filePath', 'notebook_path', 'path', 'TargetFile', 'AbsolutePath');
  return p ? clip(displayPath(p, cwd), PATH_MAX) : undefined;
}

function counts(input: Input, write: boolean): { add: number; del: number } | undefined {
  if (Array.isArray(input.edits)) {
    let add = 0;
    let del = 0;
    for (const e of input.edits as Input[]) {
      if (!e || typeof e !== 'object') continue;
      add += lines(e.new_string ?? e.newString);
      del += lines(e.old_string ?? e.oldString);
    }
    return { add, del };
  }
  const neu = input.new_string ?? input.newString ?? input.new_source;
  const old = input.old_string ?? input.oldString;
  if (typeof neu === 'string' || typeof old === 'string') return { add: lines(neu), del: lines(old) };
  if (write) {
    const content = input.content ?? input.CodeContent;
    if (typeof content === 'string') return { add: lines(content), del: 0 };
  }
  return undefined;
}

/** The key under the name: an MCP tool's short name, or the bare tool name. */
function shortName(name: string): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? `${m[1]} · ${m[2]}` : name;
}

/** A compact summary of any input: the first short string field. */
function anySummary(input: Input): string | undefined {
  for (const v of Object.values(input)) {
    if (typeof v === 'string' && v.trim()) return clip(v, 90);
  }
  return undefined;
}

/** The command a shell tool runs, written as in its line; undefined for any other tool. */
export function shellCommand(name: string, input: unknown): string | undefined {
  if (!SHELL.has(name.toLowerCase()) || !input || typeof input !== 'object') return undefined;
  const cmd = str(input as Input, 'command', 'cmd', 'CommandLine');
  return cmd && clip(cmd, COMMAND_MAX);
}

export function toolLine(name: string, rawInput: unknown, cwd?: string): string {
  const input: Input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? (rawInput as Input) : {};
  const key = name.toLowerCase();
  const label = clip(name, 60);

  if (EDIT.has(key) || WRITE.has(key)) {
    const file = filePath(input, cwd);
    const c = counts(input, WRITE.has(key));
    let line = `${GREEN}✎ ${BOLD}${label}${RESET}`;
    if (file) line += `  ${GREEN}${file}${RESET}`;
    if (c) line += `  ${GREEN}+${c.add}${RESET} ${RED}−${c.del}${RESET}`;
    return `${line}\n`;
  }

  if (SHELL.has(key)) {
    const cmd = str(input, 'command', 'cmd', 'CommandLine');
    return cmd ? `${YELLOW}$ ${clip(cmd, COMMAND_MAX)}${RESET}\n` : `${YELLOW}$ ${label}${RESET}\n`;
  }

  if (READ.has(key)) {
    const what =
      filePath(input, cwd) ??
      (str(input, 'pattern', 'query', 'url', 'Query', 'SearchPath') && clip(str(input, 'pattern', 'query', 'url', 'Query', 'SearchPath')!, 100));
    return `${DIM}◦ ${label}${what ? `  ${what}` : ''}${RESET}\n`;
  }

  if (key === 'todowrite' && Array.isArray(input.todos)) {
    const todos = input.todos as Input[];
    const done = todos.filter((t) => t && t.status === 'completed').length;
    return `${CYAN}☐ ${label}${RESET}${DIM}  ${done}/${todos.length}${RESET}\n`;
  }

  if (key === 'task' || key === 'agent') {
    const d = str(input, 'description', 'prompt');
    return `${CYAN}◆ ${label}${RESET}${d ? `${DIM}  ${clip(d, 100)}${RESET}` : ''}\n`;
  }

  const summary = anySummary(input);
  return `${CYAN}▸ ${clip(shortName(name), 60)}${RESET}${summary ? `${DIM}  ${summary}${RESET}` : ''}\n`;
}
