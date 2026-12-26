import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HubError, msg, type ImportedTicket, type IntegrationSettings } from '@hub/shared';
import { TASK_TEXT, type TaskLocale } from './task-text';

const run = promisify(execFile);

export interface ParsedTicketRef {
  source: 'github' | 'jira' | 'linear';
  key: string;
  url?: string;
  ownerRepo?: string;
  host?: string;
}

const GH_URL_RE = /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)(?:[/?#].*)?$/i;
const GH_SHORT_RE = /^#(\d+)$/;
const JIRA_BROWSE_RE = /^https?:\/\/([^/\s]+)\/(?:[^\s]*\/)?(?:browse|issues)\/([A-Z][A-Z0-9_]+-\d+)(?:[/?#].*)?$/i;
const JIRA_SELECTED_RE = /^https?:\/\/([^/\s]+)\/[^\s]*[?&]selectedIssue=([A-Z][A-Z0-9_]+-\d+)(?:[&#].*)?$/i;
const LINEAR_URL_RE = /^https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Z][A-Z0-9_]+-\d+)(?:[/?#][^\s]*)?$/i;
const KEY_ONLY_RE = /^([A-Z][A-Z0-9_]{1,12}-\d+)$/;

/** Detects a Jira, GitHub Issues or Linear ticket reference from a URL or short key. */
export function parseTicketReference(input: string, integrations?: IntegrationSettings): ParsedTicketRef | undefined {
  const s = input.trim();
  if (!s) return undefined;

  let m = GH_URL_RE.exec(s);
  if (m) return { source: 'github', ownerRepo: m[1]!, key: `#${m[2]!}`, url: s };

  m = GH_SHORT_RE.exec(s);
  if (m) return { source: 'github', key: `#${m[1]!}` };

  m = JIRA_BROWSE_RE.exec(s) ?? JIRA_SELECTED_RE.exec(s);
  if (m) {
    const host = m[1]!;
    const key = m[2]!.toUpperCase();
    return { source: 'jira', host, key, url: `https://${host}/browse/${key}` };
  }

  m = LINEAR_URL_RE.exec(s);
  if (m) return { source: 'linear', key: m[1]!.toUpperCase(), url: s };

  m = KEY_ONLY_RE.exec(s);
  if (m) {
    const key = m[1]!.toUpperCase();
    if (integrations?.jira?.baseUrl) {
      const host = integrations.jira.baseUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      return { source: 'jira', host, key, url: `https://${host}/browse/${key}` };
    }
    if (integrations?.linear?.apiKey) {
      return { source: 'linear', key };
    }
  }
  return undefined;
}

/** Finds an existing git branch that references the ticket key (e.g. APP-101 -> feature/APP-101-audit-owner). */
export function matchBranchForKey(key: string, branches: readonly string[]): string | undefined {
  const clean = key.replace(/^#/, '').toLowerCase();
  if (!clean) return undefined;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match whole token separated by start/end or non-alphanumeric chars.
  const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return branches.find((b) => re.test(b));
}

/** Converts Jira Atlassian Document Format (ADF) JSON into clean Markdown (including GFM checklists). */
export function adfToMarkdown(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node !== 'object') return '';
  const n = node as { type?: string; text?: string; attrs?: Record<string, unknown>; content?: unknown[]; marks?: { type?: string; attrs?: Record<string, unknown> }[] };
  const children = () => (n.content ?? []).map((c) => adfToMarkdown(c)).join('');

  switch (n.type) {
    case 'doc':
      return (n.content ?? []).map((c) => adfToMarkdown(c)).filter(Boolean).join('\n\n').trim();
    case 'text': {
      let t = n.text ?? '';
      for (const mark of n.marks ?? []) {
        if (mark.type === 'code') t = `\`${t}\``;
        else if (mark.type === 'strong') t = `**${t}**`;
        else if (mark.type === 'link' && typeof mark.attrs?.href === 'string') t = `[${t}](${mark.attrs.href})`;
      }
      return t;
    }
    case 'hardBreak':
      return '\n';
    case 'paragraph':
      return children().trim();
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 2)));
      return `${'#'.repeat(level)} ${children().trim()}`;
    }
    case 'bulletList':
      return (n.content ?? [])
        .map((item) => `- ${adfToMarkdown(item).replace(/\n/g, '\n  ')}`)
        .join('\n');
    case 'orderedList':
      return (n.content ?? [])
        .map((item, idx) => `${idx + 1}. ${adfToMarkdown(item).replace(/\n/g, '\n   ')}`)
        .join('\n');
    case 'listItem':
      return (n.content ?? []).map((c) => adfToMarkdown(c)).filter(Boolean).join('\n');
    case 'taskList':
      return (n.content ?? []).map((c) => adfToMarkdown(c)).filter(Boolean).join('\n');
    case 'taskItem': {
      const done = String(n.attrs?.state ?? '').toUpperCase() === 'DONE';
      return `- [${done ? 'x' : ' '}] ${children().trim()}`;
    }
    case 'codeBlock': {
      const lang = typeof n.attrs?.language === 'string' ? n.attrs.language : '';
      return `\`\`\`${lang}\n${children()}\n\`\`\``;
    }
    case 'blockquote':
      return children()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
    case 'inlineCard':
      return typeof n.attrs?.url === 'string' ? n.attrs.url : '';
    default:
      return children();
  }
}

export interface ImportTicketOptions {
  repoPath: string;
  branches: readonly string[];
  integrations?: IntegrationSettings;
  ghBin?: string;
  fetchFn?: typeof fetch;
  /** UI language: the description's source line is task data (Fase 18). */
  locale?: TaskLocale;
}

/** Credentials missing for Jira/Linear: the UI offers a button to Settings for these codes. */
function needsSettings(service: 'jira' | 'linear', key: string, branch: string | undefined): HubError {
  return new HubError(branch ? msg('ticket.needsSettingsBranch', { service, key, branch }) : msg('ticket.needsSettings', { service, key }));
}

/** Fetches a Jira, GitHub Issue or Linear ticket and matches an existing base branch when available. */
export async function importTicket(input: string, opts: ImportTicketOptions): Promise<ImportedTicket> {
  const ref = parseTicketReference(input, opts.integrations);
  if (!ref) {
    throw new HubError(msg('ticket.badReference'));
  }
  const source = TASK_TEXT[opts.locale ?? 'es'].ticketSource;
  const suggestedBranch = matchBranchForKey(ref.key, opts.branches);
  const fetchFn = opts.fetchFn ?? globalThis.fetch;

  if (ref.source === 'github') {
    const num = ref.key.replace(/^#/, '');
    const args = ['issue', 'view', num, '--json', 'number,title,body,url,labels'];
    if (ref.ownerRepo) args.push('--repo', ref.ownerRepo);
    try {
      const { stdout } = await run(opts.ghBin ?? 'gh', args, { cwd: opts.repoPath, timeout: 15_000 });
      const data = JSON.parse(stdout) as {
        number?: number;
        title?: string;
        body?: string;
        url?: string;
        labels?: { name?: string }[];
      };
      const labels = (data.labels ?? []).map((l) => l.name).filter((x): x is string => Boolean(x));
      const key = `#${data.number ?? num}`;
      return {
        source: 'github',
        key,
        url: data.url ?? ref.url,
        title: `${key}: ${(data.title ?? '').trim()}`.trim(),
        description: [data.url ? source(data.url) : '', (data.body ?? '').trim()].filter(Boolean).join('\n\n'),
        suggestedBranch,
        labels,
      };
    } catch (err) {
      const detail = (err instanceof Error ? err.message : String(err)).split('\n')[0]!;
      throw new HubError(msg('ticket.ghFailed', { key: ref.key, detail }));
    }
  }

  if (ref.source === 'jira') {
    const cfg = opts.integrations?.jira;
    const host = ref.host || cfg?.baseUrl?.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!host || !cfg?.email || !cfg?.apiToken) {
      throw needsSettings('jira', ref.key, suggestedBranch);
    }
    const url = `https://${host}/rest/api/3/issue/${encodeURIComponent(ref.key)}?fields=summary,description,labels`;
    const auth = Buffer.from(`${cfg.email}:${cfg.apiToken}`).toString('base64');
    const res = await fetchFn(url, {
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new HubError(msg('ticket.jiraHttp', { status: res.status, key: ref.key }));
    }
    const data = (await res.json()) as {
      key?: string;
      fields?: { summary?: string; description?: unknown; labels?: string[] };
    };
    const body = adfToMarkdown(data.fields?.description);
    const issueUrl = ref.url ?? `https://${host}/browse/${ref.key}`;
    return {
      source: 'jira',
      key: data.key ?? ref.key,
      url: issueUrl,
      title: `${data.key ?? ref.key}: ${(data.fields?.summary ?? '').trim()}`.trim(),
      description: [source(issueUrl), body].filter(Boolean).join('\n\n'),
      suggestedBranch,
      labels: data.fields?.labels ?? [],
    };
  }

  // Linear
  const apiKey = opts.integrations?.linear?.apiKey;
  if (!apiKey) {
    throw needsSettings('linear', ref.key, suggestedBranch);
  }
  const res = await fetchFn('https://api.linear.app/graphql', {
    method: 'POST',
    headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `query($id: String!) { issue(id: $id) { identifier title description url labels { nodes { name } } } }`,
      variables: { id: ref.key },
    }),
  });
  if (!res.ok) throw new HubError(msg('ticket.linearHttp', { status: res.status, key: ref.key }));
  const json = (await res.json()) as {
    data?: { issue?: { identifier?: string; title?: string; description?: string; url?: string; labels?: { nodes?: { name?: string }[] } } };
  };
  const issue = json.data?.issue;
  if (!issue) throw new HubError(msg('ticket.linearNotFound', { key: ref.key }));
  const issueUrl = issue.url ?? ref.url;
  return {
    source: 'linear',
    key: issue.identifier ?? ref.key,
    url: issueUrl,
    title: `${issue.identifier ?? ref.key}: ${(issue.title ?? '').trim()}`.trim(),
    description: [issueUrl ? source(issueUrl) : '', (issue.description ?? '').trim()].filter(Boolean).join('\n\n'),
    suggestedBranch,
    labels: (issue.labels?.nodes ?? []).map((l) => l.name).filter((x): x is string => Boolean(x)),
  };
}
