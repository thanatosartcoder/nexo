import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId, now, type HubDb } from '@hub/db';
import { AGENT } from './agent-text';
import type { Memory } from './memory';
import { HubError, msg, type BrowserCheck, type PublishDraft } from '@hub/shared';

export interface Decision {
  id: string;
  taskId?: string;
  title: string;
  rationale: string;
  files: string[];
  authorModel?: string;
  at: string;
}

export interface HandoffPayload {
  taskId: string;
  goal: string;
  done: string[];
  pending: string[];
  files: string[];
  decisions: string[];
  risks?: string;
}

export interface Handoff {
  id: string;
  taskId: string;
  fromModel?: string;
  toModel?: string;
  payload: HandoffPayload;
  ok?: boolean;
  at: string;
}

/** Context Hub storage: the single source of truth every agent reads and writes (SPEC §6). */
export class ContextStore {
  constructor(
    private readonly db: HubDb,
    private readonly memory: Memory,
    private readonly repoPath: string,
  ) {}

  /** Result of a browser step (Fase 27). The orchestrator created the row when the run started. */
  writeBrowserReport(runId: string, summary: string, checks: BrowserCheck[]): void {
    const res = this.db.prepare('UPDATE browser_reports SET summary = ?, checks = ?, at = ? WHERE run_id = ?').run(summary.trim(), JSON.stringify(checks), now(), runId);
    if (res.changes === 0) throw new Error(AGENT.browserReportNoRun);
  }

  async saveDecision(d: Omit<Decision, 'id' | 'at' | 'files'> & { files?: string[] }): Promise<Decision> {
    const decision: Decision = { ...d, files: d.files ?? [], id: newId('dec'), at: now() };
    this.db
      .prepare('INSERT INTO decisions (id, task_id, title, rationale, files, author_model, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(decision.id, d.taskId ?? null, d.title, d.rationale, JSON.stringify(decision.files), d.authorModel ?? null, decision.at);
    await this.memory.index('decision', decision.id, `${d.title}\n${d.rationale}`);
    return decision;
  }

  async updateDecision(id: string, title: string, rationale: string): Promise<boolean> {
    const cleanTitle = title.trim();
    const cleanBody = rationale.trim();
    if (!cleanTitle || !cleanBody) throw new HubError(msg('memory.decisionNeedsContent'));
    const res = this.db.prepare('UPDATE decisions SET title = ?, rationale = ?, at = ? WHERE id = ?').run(cleanTitle, cleanBody, now(), id);
    if (res.changes === 0) return false;
    await this.memory.index('decision', id, `${cleanTitle}\n${cleanBody}`);
    return true;
  }

  deleteDecision(id: string): boolean {
    const res = this.db.prepare('DELETE FROM decisions WHERE id = ?').run(id);
    this.memory.remove('decision', id);
    return res.changes > 0;
  }

  deleteHandoff(id: string): boolean {
    const res = this.db.prepare('DELETE FROM handoffs WHERE id = ?').run(id);
    this.memory.remove('handoff', id);
    return res.changes > 0;
  }

  async saveNote(ref: string | undefined, title: string, body: string, module?: string): Promise<string> {
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) throw new HubError(msg('memory.noteNeedsContent'));
    const id = ref?.trim() || newId('note');
    const header = module?.trim() ? `${cleanTitle} [modulo:${module.trim()}]` : cleanTitle;
    await this.memory.index('note', id, `${header}\n${cleanBody}`);
    return id;
  }

  deleteNote(ref: string): void {
    this.memory.remove('note', ref);
  }

  deleteDoc(ref: string): void {
    this.memory.remove('doc', ref);
  }

  async writeMasterContext(content: string): Promise<void> {
    writeFileSync(join(this.repoPath, 'CONTEXT.md'), content);
    if (content.trim()) await this.memory.index('context', 'CONTEXT.md', content);
    else this.memory.remove('context', 'CONTEXT.md');
  }

  recentDecisions(limit = 10): Decision[] {
    const rows = this.db.prepare('SELECT * FROM decisions ORDER BY at DESC LIMIT ?').all(limit) as Record<string, string>[];
    return rows.map((r) => ({
      id: r.id!,
      taskId: r.task_id ?? undefined,
      title: r.title!,
      rationale: r.rationale!,
      files: JSON.parse(r.files ?? '[]'),
      authorModel: r.author_model ?? undefined,
      at: r.at!,
    }));
  }

  async writeHandoff(payload: HandoffPayload, fromModel?: string, toModel?: string): Promise<Handoff> {
    const h: Handoff = { id: newId('hof'), taskId: payload.taskId, fromModel, toModel, payload, at: now() };
    this.db
      .prepare('INSERT INTO handoffs (id, task_id, from_model, to_model, payload, ok, at) VALUES (?, ?, ?, ?, ?, NULL, ?)')
      .run(h.id, h.taskId, fromModel ?? null, toModel ?? null, JSON.stringify(payload), h.at);
    await this.memory.index('handoff', h.id, formatHandoff(h));
    return h;
  }

  getHandoff(taskId: string): Handoff | undefined {
    const r = this.db
      .prepare('SELECT * FROM handoffs WHERE task_id = ? ORDER BY at DESC, rowid DESC LIMIT 1')
      .get(taskId) as Record<string, string | number | null> | undefined;
    if (!r) return undefined;
    return {
      id: String(r.id),
      taskId: String(r.task_id),
      fromModel: (r.from_model as string) ?? undefined,
      toModel: (r.to_model as string) ?? undefined,
      payload: JSON.parse(String(r.payload)),
      ok: r.ok === null ? undefined : r.ok === 1,
      at: String(r.at),
    };
  }

  setHandoffTarget(handoffId: string, toModel: string): void {
    this.db.prepare('UPDATE handoffs SET to_model = ? WHERE id = ?').run(toModel, handoffId);
  }

  addFileTouched(taskId: string, path: string, runId?: string): void {
    this.db
      .prepare('INSERT INTO task_files (task_id, path, run_id, at) VALUES (?, ?, ?, ?) ON CONFLICT(task_id, path) DO UPDATE SET run_id = excluded.run_id, at = excluded.at')
      .run(taskId, path, runId ?? null, now());
  }

  listFilesTouched(taskId: string): string[] {
    return (this.db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
  }

  /** Step outcome reported by an agent inside a workflow (Fase 6.3). */
  reportStepResult(runId: string, ok: boolean, reason?: string): void {
    this.db
      .prepare('UPDATE runs SET step_result = ? WHERE id = ?')
      .run(JSON.stringify({ ok, ...(reason?.trim() ? { reason: reason.trim() } : {}) }), runId);
  }

  /** Local PR review draft written by a Reviewer agent (Fase 7.5); never posted to GitHub. */
  writeReviewDraft(
    taskId: string,
    summary: string,
    comments: { path: string; line: number; body: string }[],
    authorModel?: string,
  ): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO review_drafts (task_id, summary, comments, author_model, at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(taskId, summary.trim(), JSON.stringify(comments), authorModel ?? null, now());
  }

  /** Pull request draft of a publish step. Nothing is published: the person reviews it in Nexo first. */
  writePublishDraft(taskId: string, d: PublishDraft, authorModel?: string): void {
    // The target and the files the person chose survive a rewrite; the last failure does not.
    this.db
      .prepare(
        `INSERT INTO publish_drafts (task_id, title, body, commit_message, branch, author_model, at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET title = excluded.title, body = excluded.body, commit_message = excluded.commit_message,
           branch = excluded.branch, author_model = excluded.author_model, at = excluded.at, failure = NULL`,
      )
      .run(taskId, d.title.trim(), d.body.trim(), d.commitMessage.trim(), d.branch.trim(), authorModel ?? null, now());
  }

  readMasterContext(): string {
    const file = join(this.repoPath, 'CONTEXT.md');
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  }

  /** Project summary, conventions and relevant decisions (MCP get_project_context). */
  async getProjectContext(topic?: string): Promise<string> {
    const parts: string[] = [];
    const master = this.readMasterContext().trim();
    parts.push(`${AGENT.projectContextHeader}\n\n${master || AGENT.noContextFile}`);

    const decisions = this.recentDecisions(8);
    if (decisions.length) {
      parts.push(`${AGENT.recentDecisionsHeader}\n\n` + decisions.map((d) => `- **${d.title}**: ${d.rationale}`).join('\n'));
    }
    if (topic) {
      const hits = await this.memory.search(topic, 5);
      if (hits.length) {
        parts.push(`${AGENT.relatedMemoryHeader(topic)}\n\n` + hits.map((h) => `- (${h.source}) ${h.text.replaceAll('\n', ' ')}`).join('\n'));
      }
    }
    return parts.join('\n\n');
  }
}

export function formatHandoff(h: Handoff): string {
  const p = h.payload;
  const list = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((i) => `- ${i}`).join('\n')}` : '');
  return [
    AGENT.handoffTitle(p.taskId, h.fromModel ?? undefined),
    `${AGENT.handoffGoal}: ${p.goal}`,
    list(AGENT.handoffDone, p.done),
    list(AGENT.handoffPending, p.pending),
    list(AGENT.handoffFiles, p.files),
    list(AGENT.handoffDecisions, p.decisions),
    p.risks ? `${AGENT.handoffRisks}: ${p.risks}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Bootstrap prompt for the agent that receives the baton (SPEC §6.3): it gets the
 * handoff and the project context inline, and is told the MCP tools exist.
 */
export function buildHandoffPrompt(h: Handoff, projectContext: string, userNote?: string): string {
  return [
    AGENT.handoffPromptIntro,
    formatHandoff(h),
    projectContext,
    userNote ? AGENT.handoffPromptNote(userNote) : AGENT.handoffPromptContinue,
    AGENT.handoffPromptOutro,
  ].join('\n\n---\n\n');
}
