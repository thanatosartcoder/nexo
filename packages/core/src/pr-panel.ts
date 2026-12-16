import { spawn } from 'node:child_process';
import type {
  FileDiff,
  PrCheckConclusion,
  PrCheckRun,
  PrCheckStatus,
  PrCommitEntry,
  PrDetail,
  PrFileEntry,
  PrPanelError,
  PrReviewComment,
  PrReviewEntry,
  PrStateFilter,
  PrSummary,
} from '@hub/shared';

export type GhProbe = (
  bin: string,
  args: string[],
  timeoutMs: number,
  cwd: string,
) => Promise<{ ok: boolean; stdout: string; stderr: string }>;

const LIST_FIELDS =
  'number,title,url,state,isDraft,author,headRefName,baseRefName,headRefOid,additions,deletions,changedFiles,reviewDecision,mergeable,mergeStateStatus,labels,reviewRequests,updatedAt,statusCheckRollup';
const DETAIL_FIELDS = `${LIST_FIELDS},body,reviews,comments,commits,files`;
const DEFAULT_TIMEOUT_MS = 30_000;
const VIEWER_TIMEOUT_MS = 15_000;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

/** Runs `gh` directly with an argument array (no shell interpolation) and captures stdout + stderr. */
function defaultGhProbe(bin: string, args: string[], timeoutMs: number, cwd: string): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (ok: boolean, extraErr?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const errOut = extraErr && !stderr.trim() ? extraErr : stderr;
      resolve({ ok, stdout, stderr: errOut });
    };

    const child = spawn(bin, args, {
      cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      child.kill();
      finish(false, 'Tiempo de espera agotado al ejecutar `gh`.');
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      finish(false, err.message || String(err));
    });
    child.on('close', (code) => {
      finish(code === 0);
    });
  });
}

function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

/** Allows only http(s) URLs so untrusted GitHub payloads cannot inject unsafe schemes. */
export function safeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined;
}

/** Extracts the numeric GitHub Actions run ID from a check details URL. */
export function extractRunId(url?: string): string | undefined {
  if (!url) return undefined;
  const match = /\/actions\/runs\/(\d+)/.exec(url);
  return match?.[1];
}

function mapCheckRunStatus(raw: unknown, hasConclusion: boolean): PrCheckStatus {
  switch (String(raw ?? '').toUpperCase()) {
    case 'QUEUED':
    case 'WAITING':
    case 'PENDING':
    case 'REQUESTED':
      return 'queued';
    case 'IN_PROGRESS':
      return 'in_progress';
    case 'COMPLETED':
      return 'completed';
    default:
      return hasConclusion ? 'completed' : 'queued';
  }
}

function mapCheckRunConclusion(raw: unknown, status: PrCheckStatus): PrCheckConclusion {
  if (status !== 'completed') return 'pending';
  switch (String(raw ?? '').toUpperCase()) {
    case 'SUCCESS':
      return 'success';
    case 'FAILURE':
    case 'STARTUP_FAILURE':
      return 'failure';
    case 'NEUTRAL':
    case 'STALE':
      return 'neutral';
    case 'CANCELLED':
      return 'cancelled';
    case 'SKIPPED':
      return 'skipped';
    case 'TIMED_OUT':
      return 'timed_out';
    case 'ACTION_REQUIRED':
      return 'action_required';
    default:
      return 'pending';
  }
}

/** Normalizes GitHub GraphQL `statusCheckRollup` items (`CheckRun` and `StatusContext`). */
export function normalizeCheckRollup(raw: unknown): PrCheckRun[] {
  if (!Array.isArray(raw)) return [];
  const out: PrCheckRun[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const typename = typeof rec.__typename === 'string' ? rec.__typename : '';
    const isStatusContext =
      typename === 'StatusContext' || (!typename && typeof rec.context === 'string' && typeof rec.state === 'string');

    if (isStatusContext) {
      const name = typeof rec.context === 'string' && rec.context ? rec.context : 'status';
      const state = String(rec.state ?? '').toUpperCase();
      let status: PrCheckStatus = 'in_progress';
      let conclusion: PrCheckConclusion = 'pending';
      if (state === 'SUCCESS') {
        status = 'completed';
        conclusion = 'success';
      } else if (state === 'FAILURE' || state === 'ERROR') {
        status = 'completed';
        conclusion = 'failure';
      } else if (state === 'PENDING' || state === 'EXPECTED') {
        status = 'in_progress';
        conclusion = 'pending';
      }
      const detailsUrl = safeHttpUrl(rec.targetUrl);
      const startedAt =
        typeof rec.startedAt === 'string' && rec.startedAt
          ? rec.startedAt
          : typeof rec.createdAt === 'string' && rec.createdAt
            ? rec.createdAt
            : undefined;
      const runId = extractRunId(detailsUrl);
      const id = typeof rec.id === 'string' && rec.id ? rec.id : `status:${name}:${i}`;
      out.push({
        id,
        name,
        status,
        conclusion,
        ...(startedAt ? { startedAt } : {}),
        ...(detailsUrl ? { detailsUrl } : {}),
        ...(runId ? { runId } : {}),
      });
      continue;
    }

    const name = typeof rec.name === 'string' && rec.name ? rec.name : 'check';
    const workflowName = typeof rec.workflowName === 'string' && rec.workflowName ? rec.workflowName : undefined;
    const hasConclusion = typeof rec.conclusion === 'string' && rec.conclusion.trim().length > 0;
    const status = mapCheckRunStatus(rec.status, hasConclusion);
    const conclusion = mapCheckRunConclusion(rec.conclusion, status);
    const detailsUrl = safeHttpUrl(rec.detailsUrl);
    const startedAt = typeof rec.startedAt === 'string' && rec.startedAt ? rec.startedAt : undefined;
    const completedAt = typeof rec.completedAt === 'string' && rec.completedAt ? rec.completedAt : undefined;
    const runId = extractRunId(detailsUrl);
    const id = typeof rec.id === 'string' && rec.id ? rec.id : `check:${workflowName ?? ''}:${name}:${i}`;
    out.push({
      id,
      name,
      ...(workflowName ? { workflowName } : {}),
      status,
      conclusion,
      ...(startedAt ? { startedAt } : {}),
      ...(completedAt ? { completedAt } : {}),
      ...(detailsUrl ? { detailsUrl } : {}),
      ...(runId ? { runId } : {}),
    });
  }

  return out;
}

/** True when any check is queued or actively running. */
export function hasRunningChecks(checks: readonly PrCheckRun[]): boolean {
  return checks.some((c) => c.status === 'queued' || c.status === 'in_progress');
}

function unquoteDiffPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Parses unified `git diff` / `gh pr diff` output into structured per-file diffs. */
export function parseUnifiedDiff(raw: string, patchLimit = 120_000): FileDiff[] {
  if (!raw || !raw.trim()) return [];
  const chunks = raw.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
  const files: FileDiff[] = [];

  for (const chunk of chunks) {
    const lines = chunk.split('\n');
    const firstLine = lines[0] ?? '';
    const pathMatch = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+?))$/.exec(firstLine);
    let path = pathMatch?.[3] ?? pathMatch?.[4] ?? pathMatch?.[1] ?? pathMatch?.[2] ?? '';

    let status: FileDiff['status'] = 'modified';
    let binary = false;
    let additions = 0;
    let deletions = 0;
    let inHunk = false;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (!inHunk) {
        if (line.startsWith('@@')) {
          inHunk = true;
          continue;
        }
        if (line.startsWith('new file mode ')) status = 'added';
        else if (line.startsWith('deleted file mode ')) status = 'deleted';
        else if (line.startsWith('rename from ')) status = 'renamed';
        else if (line.startsWith('rename to ')) {
          status = 'renamed';
          path = unquoteDiffPath(line.slice('rename to '.length));
        } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
          binary = true;
        }
        continue;
      }

      if (binary) continue;
      if (line.startsWith('+')) additions++;
      else if (line.startsWith('-')) deletions++;
    }

    if (!path) continue;
    const truncated = chunk.length > patchLimit;
    const patch = truncated ? chunk.slice(0, patchLimit) : chunk;
    files.push({
      path,
      status,
      additions: binary ? 0 : additions,
      deletions: binary ? 0 : deletions,
      patch,
      ...(binary ? { binary: true } : {}),
      ...(truncated ? { truncated: true } : {}),
    });
  }

  return files;
}

function compareIsoDate(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  return a.localeCompare(b);
}

/** Groups inline PR review comments into root threads ordered chronologically. */
export function groupReviewThreads(comments: PrReviewComment[]): PrReviewComment[][] {
  const byId = new Map<number, PrReviewComment>();
  for (const c of comments) byId.set(c.id, c);

  const resolveRootId = (comment: PrReviewComment): number => {
    let cur: PrReviewComment | undefined = comment;
    let rootId = comment.id;
    const visited = new Set<number>([comment.id]);
    while (cur?.inReplyToId !== undefined) {
      const parentId = cur.inReplyToId;
      if (visited.has(parentId)) break;
      visited.add(parentId);
      rootId = parentId;
      cur = byId.get(parentId);
    }
    return rootId;
  };

  const groups = new Map<number, PrReviewComment[]>();
  for (const comment of comments) {
    const rootId = resolveRootId(comment);
    const list = groups.get(rootId);
    if (list) list.push(comment);
    else groups.set(rootId, [comment]);
  }

  const threads: { rootCreatedAt: string; rootId: number; items: PrReviewComment[] }[] = [];
  for (const [rootId, items] of groups) {
    items.sort((a, b) => compareIsoDate(a.createdAt, b.createdAt) || a.id - b.id);
    const root = byId.get(rootId) ?? items[0]!;
    threads.push({ rootCreatedAt: root.createdAt, rootId, items });
  }

  threads.sort((a, b) => compareIsoDate(a.rootCreatedAt, b.rootCreatedAt) || a.rootId - b.rootId);
  return threads.map((t) => t.items);
}

/** Classifies `gh` stderr/stdout failures into structured UI error codes. */
export function classifyGhError(stderr: string, stdout?: string): PrPanelError {
  const combined = stripAnsi(`${stderr ?? ''}\n${stdout ?? ''}`).trim();

  const isMissingBinary =
    /\benoent\b|command not found|no such file or directory/i.test(combined) ||
    (!/\bhttp\s*\d{3}\b|\b404\b|\bgraphql\b/i.test(combined) &&
      /^(?:[\w./-]+:\s*(?:\d+:\s*)?)?[\w./-]*gh:\s*not found$/m.test(combined));

  if (isMissingBinary) {
    return {
      code: 'no-gh',
      message: 'No se encontró GitHub CLI (`gh`). Instálalo (por ejemplo `brew install gh`) para usar el panel de PRs.',
    };
  }
  if (/gh auth login|not logged into|authentication|http 401|\b401\b|bad credentials/i.test(combined)) {
    return {
      code: 'no-auth',
      message: 'GitHub CLI (`gh`) no tiene sesión iniciada. Ejecuta `gh auth login` en tu terminal.',
    };
  }
  if (/none of the git remotes|not a git repository|could not resolve to a repository|no git remotes/i.test(combined)) {
    return {
      code: 'no-remote',
      message: 'Este repositorio no tiene un remoto de GitHub configurado.',
    };
  }

  const cleaned = combined.replace(/\n{3,}/g, '\n\n').slice(0, 400).trim();
  return {
    code: 'error',
    message: cleaned || 'No se pudo completar la operación con GitHub CLI (`gh`).',
  };
}

/** Cleans ANSI sequences and retains the most relevant tail lines/characters of a CI log. */
export function truncateCheckLog(raw: string, maxLines = 400, maxChars = 120_000): { log: string; truncated: boolean } {
  const clean = stripAnsi(raw ?? '').replace(/\r\n/g, '\n');
  let lines = clean.split('\n');
  let truncated = false;

  if (lines.length > maxLines) {
    lines = lines.slice(-maxLines);
    truncated = true;
  }

  let log = lines.join('\n');
  if (log.length > maxChars) {
    log = log.slice(-maxChars);
    truncated = true;
  }

  return { log, truncated };
}

function assertPrNumber(number: number): void {
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error('Número de PR inválido.');
  }
}

function assertRunId(runId: string): void {
  if (!/^\d+$/.test(runId)) {
    throw new Error('ID de ejecución de CI inválido.');
  }
}

function parsePaginatedJsonArray(raw: string): unknown[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // `gh api --paginate` concatenates JSON arrays across pages (`[...][...]`).
    const merged: unknown[] = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;

    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[') {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === ']') {
        depth--;
        if (depth === 0 && start >= 0) {
          try {
            const page = JSON.parse(trimmed.slice(start, i + 1));
            if (Array.isArray(page)) merged.push(...page);
          } catch {
            // Skip malformed segment.
          }
          start = -1;
        }
      }
    }
    return merged;
  }
}

function mapReviewDecision(raw: unknown): PrSummary['reviewDecision'] {
  if (raw === 'APPROVED' || raw === 'CHANGES_REQUESTED' || raw === 'REVIEW_REQUIRED' || raw === '') {
    return raw;
  }
  return undefined;
}

function mapMergeable(raw: unknown): PrSummary['mergeable'] {
  if (raw === 'MERGEABLE' || raw === 'CONFLICTING' || raw === 'UNKNOWN') return raw;
  return undefined;
}

function mapPrState(raw: unknown): PrSummary['state'] {
  if (raw === 'CLOSED' || raw === 'MERGED' || raw === 'OPEN') return raw;
  return 'OPEN';
}

function mapReviewRequests(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item) {
      names.push(item);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const nested = rec.requestedReviewer && typeof rec.requestedReviewer === 'object' ? (rec.requestedReviewer as Record<string, unknown>) : undefined;
    const candidate = rec.login ?? rec.slug ?? rec.name ?? nested?.login ?? nested?.slug ?? nested?.name;
    if (typeof candidate === 'string' && candidate) names.push(candidate);
  }
  return names;
}

function mapPrSummary(raw: Record<string, unknown>): PrSummary {
  const authorObj = raw.author && typeof raw.author === 'object' ? (raw.author as Record<string, unknown>) : undefined;
  const author =
    typeof authorObj?.login === 'string'
      ? authorObj.login
      : typeof raw.author === 'string'
        ? raw.author
        : 'ghost';

  const labels: { name: string; color?: string }[] = [];
  if (Array.isArray(raw.labels)) {
    for (const item of raw.labels) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.name === 'string' && rec.name) {
        labels.push({
          name: rec.name,
          ...(typeof rec.color === 'string' && rec.color ? { color: rec.color } : {}),
        });
      }
    }
  }

  const reviewDecision = mapReviewDecision(raw.reviewDecision);
  const mergeable = mapMergeable(raw.mergeable);
  const mergeStateStatus = typeof raw.mergeStateStatus === 'string' && raw.mergeStateStatus ? raw.mergeStateStatus : undefined;

  return {
    number: Number(raw.number),
    title: String(raw.title ?? ''),
    url: safeHttpUrl(raw.url) ?? '',
    state: mapPrState(raw.state),
    isDraft: Boolean(raw.isDraft),
    author,
    headRefName: String(raw.headRefName ?? ''),
    baseRefName: String(raw.baseRefName ?? ''),
    headRefOid: String(raw.headRefOid ?? ''),
    additions: Number(raw.additions) || 0,
    deletions: Number(raw.deletions) || 0,
    changedFiles: Number(raw.changedFiles) || 0,
    ...(reviewDecision !== undefined ? { reviewDecision } : {}),
    ...(mergeable !== undefined ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    labels,
    reviewRequests: mapReviewRequests(raw.reviewRequests),
    updatedAt: String(raw.updatedAt ?? ''),
    checks: normalizeCheckRollup(raw.statusCheckRollup),
  };
}

function mapReviewState(raw: unknown): PrReviewEntry['state'] {
  switch (raw) {
    case 'APPROVED':
    case 'CHANGES_REQUESTED':
    case 'COMMENTED':
    case 'DISMISSED':
    case 'PENDING':
      return raw;
    default:
      return 'COMMENTED';
  }
}

function mapReviews(raw: unknown): PrReviewEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => {
      const authorObj = r.author && typeof r.author === 'object' ? (r.author as Record<string, unknown>) : undefined;
      return {
        id: typeof r.id === 'string' && r.id ? r.id : `review:${i}`,
        author: typeof authorObj?.login === 'string' ? authorObj.login : 'ghost',
        state: mapReviewState(r.state),
        body: String(r.body ?? ''),
        submittedAt: String(r.submittedAt ?? r.createdAt ?? ''),
      };
    });
}

function mapIssueComments(raw: unknown): PrReviewComment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, i) => {
      const authorObj = c.author && typeof c.author === 'object' ? (c.author as Record<string, unknown>) : undefined;
      const numericId =
        typeof c.databaseId === 'number'
          ? c.databaseId
          : typeof c.id === 'number'
            ? c.id
            : typeof c.id === 'string' && /^\d+$/.test(c.id)
              ? Number(c.id)
              : i + 1;
      const url = safeHttpUrl(c.url);
      return {
        id: numericId,
        author: typeof authorObj?.login === 'string' ? authorObj.login : 'ghost',
        body: String(c.body ?? ''),
        createdAt: String(c.createdAt ?? c.created_at ?? ''),
        ...(url ? { url } : {}),
      };
    });
}

function mapInlineReviewComments(raw: unknown[]): PrReviewComment[] {
  const out: PrReviewComment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const id = Number(c.id);
    if (!Number.isFinite(id)) continue;
    const userObj = c.user && typeof c.user === 'object' ? (c.user as Record<string, unknown>) : undefined;
    const authorObj = c.author && typeof c.author === 'object' ? (c.author as Record<string, unknown>) : undefined;
    const author =
      typeof userObj?.login === 'string'
        ? userObj.login
        : typeof authorObj?.login === 'string'
          ? authorObj.login
          : 'ghost';
    const rawLine = c.line ?? c.original_line;
    const line = typeof rawLine === 'number' && Number.isFinite(rawLine) ? rawLine : undefined;
    const inReplyToId = typeof c.in_reply_to_id === 'number' && Number.isFinite(c.in_reply_to_id) ? c.in_reply_to_id : undefined;
    const url = safeHttpUrl(c.html_url) ?? safeHttpUrl(c.url);
    out.push({
      id,
      author,
      body: String(c.body ?? ''),
      ...(typeof c.path === 'string' && c.path ? { path: c.path } : {}),
      ...(line !== undefined ? { line } : {}),
      ...(typeof c.diff_hunk === 'string' && c.diff_hunk ? { diffHunk: c.diff_hunk } : {}),
      ...(inReplyToId !== undefined ? { inReplyToId } : {}),
      createdAt: String(c.created_at ?? c.createdAt ?? ''),
      ...(url ? { url } : {}),
    });
  }
  return out;
}

function mapCommits(raw: unknown): PrCommitEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c) => {
      const authors = Array.isArray(c.authors) ? c.authors : [];
      const firstAuthor = authors[0] && typeof authors[0] === 'object' ? (authors[0] as Record<string, unknown>) : undefined;
      const singleAuthor = c.author && typeof c.author === 'object' ? (c.author as Record<string, unknown>) : undefined;
      const author =
        typeof firstAuthor?.login === 'string' && firstAuthor.login
          ? firstAuthor.login
          : typeof firstAuthor?.name === 'string' && firstAuthor.name
            ? firstAuthor.name
            : typeof singleAuthor?.login === 'string' && singleAuthor.login
              ? singleAuthor.login
              : typeof singleAuthor?.name === 'string' && singleAuthor.name
                ? singleAuthor.name
                : 'unknown';
      return {
        oid: String(c.oid ?? ''),
        messageHeadline: String(c.messageHeadline ?? ''),
        author,
        committedDate: String(c.committedDate ?? ''),
      };
    });
}

function mapFiles(raw: unknown): PrFileEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
    .map((f) => {
      const status =
        typeof f.status === 'string' && f.status
          ? f.status
          : typeof f.changeType === 'string' && f.changeType
            ? f.changeType
            : undefined;
      return {
        path: String(f.path ?? ''),
        additions: Number(f.additions) || 0,
        deletions: Number(f.deletions) || 0,
        ...(status ? { status } : {}),
      };
    });
}

/**
 * Isolated GitHub PRs & CI service backed exclusively by the official local `gh` CLI.
 * Never reads or persists OAuth tokens; scoped to `repoPath`.
 */
export class PrPanelService {
  private cachedViewerLogin?: string;

  constructor(
    private readonly repoPath: string,
    private readonly ghBin = 'gh',
    private readonly runProbe: GhProbe = defaultGhProbe,
  ) {}

  async viewerLogin(): Promise<string | undefined> {
    if (this.cachedViewerLogin !== undefined) return this.cachedViewerLogin;
    const res = await this.runProbe(this.ghBin, ['api', 'user', '--jq', '.login'], VIEWER_TIMEOUT_MS, this.repoPath);
    if (!res.ok) return undefined;
    const login = res.stdout.trim();
    if (!login) return undefined;
    this.cachedViewerLogin = login;
    return login;
  }

  async list(state: PrStateFilter = 'open'): Promise<{ prs: PrSummary[]; viewerLogin?: string; error?: PrPanelError }> {
    const res = await this.runProbe(
      this.ghBin,
      ['pr', 'list', '--state', state, '--limit', '40', '--json', LIST_FIELDS],
      DEFAULT_TIMEOUT_MS,
      this.repoPath,
    );
    if (!res.ok) {
      return {
        prs: [],
        ...(this.cachedViewerLogin ? { viewerLogin: this.cachedViewerLogin } : {}),
        error: classifyGhError(res.stderr, res.stdout),
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      return {
        prs: [],
        ...(this.cachedViewerLogin ? { viewerLogin: this.cachedViewerLogin } : {}),
        error: { code: 'error', message: 'Respuesta inválida de GitHub CLI al listar PRs.' },
      };
    }
    if (!Array.isArray(parsed)) {
      return {
        prs: [],
        ...(this.cachedViewerLogin ? { viewerLogin: this.cachedViewerLogin } : {}),
        error: { code: 'error', message: 'Respuesta inesperada de GitHub CLI al listar PRs.' },
      };
    }

    const prs = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => mapPrSummary(item));

    const viewerLogin = await this.viewerLogin();
    return {
      prs,
      ...(viewerLogin ? { viewerLogin } : {}),
    };
  }

  async detail(number: number): Promise<PrDetail> {
    assertPrNumber(number);
    const [viewRes, inlineRes] = await Promise.all([
      this.runProbe(this.ghBin, ['pr', 'view', String(number), '--json', DETAIL_FIELDS], DEFAULT_TIMEOUT_MS, this.repoPath),
      this.runProbe(
        this.ghBin,
        ['api', `repos/{owner}/{repo}/pulls/${number}/comments`, '--paginate'],
        DEFAULT_TIMEOUT_MS,
        this.repoPath,
      ),
    ]);

    if (!viewRes.ok) {
      throw new Error(classifyGhError(viewRes.stderr, viewRes.stdout).message);
    }

    let raw: Record<string, unknown>;
    try {
      const parsed = JSON.parse(viewRes.stdout);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('not an object');
      }
      raw = parsed as Record<string, unknown>;
    } catch {
      throw new Error(`Respuesta inválida de GitHub CLI al cargar el PR #${number}.`);
    }

    const inlineComments = inlineRes.ok ? mapInlineReviewComments(parsePaginatedJsonArray(inlineRes.stdout)) : [];

    return {
      ...mapPrSummary(raw),
      body: String(raw.body ?? ''),
      reviews: mapReviews(raw.reviews),
      comments: mapIssueComments(raw.comments),
      reviewThreads: groupReviewThreads(inlineComments),
      commits: mapCommits(raw.commits),
      files: mapFiles(raw.files),
    };
  }

  async diff(number: number): Promise<FileDiff[]> {
    assertPrNumber(number);
    const res = await this.runProbe(this.ghBin, ['pr', 'diff', String(number)], DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }
    return parseUnifiedDiff(res.stdout);
  }

  async checkLog(runId: string): Promise<{ log: string; truncated: boolean }> {
    assertRunId(runId);
    const failedRes = await this.runProbe(this.ghBin, ['run', 'view', runId, '--log-failed'], DEFAULT_TIMEOUT_MS, this.repoPath);
    if (failedRes.ok && failedRes.stdout.trim().length > 0) {
      return truncateCheckLog(failedRes.stdout);
    }
    const fullRes = await this.runProbe(this.ghBin, ['run', 'view', runId, '--log'], DEFAULT_TIMEOUT_MS, this.repoPath);
    if (fullRes.ok) {
      return truncateCheckLog(fullRes.stdout);
    }
    throw new Error(classifyGhError(fullRes.stderr || failedRes.stderr, fullRes.stdout || failedRes.stdout).message);
  }

  async comment(number: number, body: string): Promise<void> {
    assertPrNumber(number);
    if (!body || !body.trim()) {
      throw new Error('El comentario no puede estar vacío.');
    }
    const res = await this.runProbe(this.ghBin, ['pr', 'comment', String(number), '--body', body], DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }
  }

  async review(number: number, event: 'approve' | 'request_changes' | 'comment', body?: string): Promise<void> {
    assertPrNumber(number);
    const flagMap = {
      approve: '--approve',
      request_changes: '--request-changes',
      comment: '--comment',
    } as const;
    const flag = flagMap[event];
    if (!flag) {
      throw new Error('Tipo de revisión inválido.');
    }
    const args = ['pr', 'review', String(number), flag];
    if (body && body.trim()) {
      args.push('--body', body);
    }
    const res = await this.runProbe(this.ghBin, args, DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }
  }

  async merge(number: number, method: 'squash' | 'merge' | 'rebase', deleteBranch?: boolean): Promise<void> {
    assertPrNumber(number);
    const flagMap = {
      squash: '--squash',
      merge: '--merge',
      rebase: '--rebase',
    } as const;
    const flag = flagMap[method];
    if (!flag) {
      throw new Error('Método de merge inválido.');
    }
    const args = ['pr', 'merge', String(number), flag];
    if (deleteBranch) args.push('--delete-branch');
    const res = await this.runProbe(this.ghBin, args, DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }
  }

  async rerunCheck(runId: string, failedOnly = true): Promise<void> {
    assertRunId(runId);
    const args = ['run', 'rerun', runId];
    if (failedOnly) args.push('--failed');
    const res = await this.runProbe(this.ghBin, args, DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }
  }

  async create(input: {
    title: string;
    body?: string;
    head: string;
    base?: string;
    draft?: boolean;
  }): Promise<{ url: string; number?: number }> {
    const title = input.title.trim();
    const head = input.head.trim();
    if (!title) throw new Error('El título del PR es obligatorio.');
    if (!head) throw new Error('La rama origen (head) es obligatoria.');

    const args = ['pr', 'create', '--title', title, '--body', input.body ?? '', '--head', head];
    if (input.base?.trim()) args.push('--base', input.base.trim());
    if (input.draft) args.push('--draft');

    const res = await this.runProbe(this.ghBin, args, DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) {
      throw new Error(classifyGhError(res.stderr, res.stdout).message);
    }

    const prUrlMatch = /https?:\/\/\S+\/pull\/(\d+)/.exec(res.stdout);
    if (prUrlMatch) {
      return { url: prUrlMatch[0], number: Number(prUrlMatch[1]) };
    }
    const anyUrlMatch = /https?:\/\/\S+/.exec(res.stdout);
    return { url: anyUrlMatch?.[0] ?? res.stdout.trim() };
  }
}
