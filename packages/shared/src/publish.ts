import type { Msg } from './messages';

/** What an agent prepares, and the person edits, before a pull request. */
export interface PublishDraft {
  title: string;
  body: string;
  commitMessage: string;
  branch: string;
}

/** What the person approved in the card. */
export interface PublishInput extends PublishDraft {
  base: string;
  /** Uncommitted files that go in. Only paths the card showed. */
  include: string[];
  /** The open PR the card showed for the branch; another one stops the publication. */
  expectedPr?: number;
}

export interface PublishFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  /** Looks like a secret: left out unless the person ticks it. */
  sensitive?: boolean;
}

export type PublishPhase = 'idle' | 'checking' | 'committing' | 'pushing' | 'opening';

export interface PublishFailure {
  phase: PublishPhase;
  msg: Msg;
  /** What git or a hook printed, without colors or credentials. */
  output?: string;
  /** A hook rejected the change: an agent can fix it. */
  fixable: boolean;
}

export interface PublishView {
  taskId: string;
  phase: PublishPhase;
  draft: PublishDraft;
  /** Changes when the draft is written again; the form starts over only then. */
  draftAt: string;
  base: string;
  defaultBranch?: string;
  ticket?: string;
  /** Files already in commits, against the base (at most 300). */
  committed: PublishFile[];
  committedTotal: number;
  uncommitted: (PublishFile & { include: boolean })[];
  existingPr?: { number: number; url: string };
  /** GitHub could not be asked: the card shows only what is local. */
  githubError?: Msg;
  failure?: PublishFailure;
}

const KEY = /(?:^|[\s[(])([A-Z][A-Z0-9_]{1,12}-\d+)(?=$|[\s:\]),.])/g;
/** Written like a ticket key, but technical names. */
const NOT_A_TICKET = /^(?:UTF|SHA|ISO|RFC|HTTP|TLS|AES|RSA|CVE|MD|ES)-/;
const LINK_KEY = /https?:\/\/\S+?\/(?:browse|issue|issues)\/([A-Z][A-Z0-9_]+-\d+)\b/i;
const GH_ISSUE = /https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/(\d+)\b/i;

/** Ticket of a task: the key its title carries (importing a ticket writes it there), else a ticket link in the description. */
export function ticketIn(title: string, description?: string): string | undefined {
  for (const m of title.matchAll(KEY)) if (!NOT_A_TICKET.test(m[1]!)) return m[1]!;
  const issue = /^#(\d+)\b/.exec(title.trim());
  if (issue) return `#${issue[1]}`;
  const text = description ?? '';
  const link = LINK_KEY.exec(text);
  if (link) return link[1]!.toUpperCase();
  const gh = GH_ISSUE.exec(text);
  return gh ? `#${gh[1]}` : undefined;
}

export function branchCarriesTicket(branch: string, ticket: string): boolean {
  const key = ticket.replace(/^#/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${key}(?:$|[^a-z0-9])`, 'i').test(branch);
}

export function suggestBranch(title: string, ticket?: string): string {
  const rest = ticket ? title.replace(ticket, ' ') : title;
  const slug = rest
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  if (!ticket) return `nexo/${slug || 'task'}`;
  return `feature/${ticket.replace(/^#/, '')}${slug ? `-${slug}` : ''}`;
}

const PROTECTED = /^(?:main|master|trunk|develop|development|dev|staging|stage|production|prod|release|releases\/.+|release\/.+)$/i;

/** Why Nexo will not push to this branch, before asking GitHub. */
export function branchProblem(branch: string, ctx: { base: string; defaultBranch?: string }): 'empty' | 'base' | 'protected' | undefined {
  const name = branch.trim().toLowerCase();
  if (!name) return 'empty';
  if (name === ctx.base.trim().toLowerCase()) return 'base';
  if (name === ctx.defaultBranch?.toLowerCase() || PROTECTED.test(name)) return 'protected';
  return undefined;
}

/** Files that usually hold secrets. A hint for the default ticks, not a scan of their content. */
export function looksSensitive(path: string): boolean {
  const name = path.split('/').at(-1)!.toLowerCase();
  if (/^\.env(?:\.|$)/.test(name)) return !/\.(?:example|sample|template|dist)$/.test(name);
  return /\.(?:pem|key|p12|pfx|keystore)$/.test(name) || /^id_(?:rsa|dsa|ecdsa|ed25519)$/.test(name);
}
