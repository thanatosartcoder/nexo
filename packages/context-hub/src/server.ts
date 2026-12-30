import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AGENT } from './agent-text';
import { formatFileLine, type CodeIndex } from './code-index';
import type { Memory } from './memory';
import { formatHandoff, type ContextStore } from './store';

export interface RunContext {
  /** Set by the orchestrator through the MCP config env, so agents needn't pass it. */
  taskId?: string;
  model?: string;
  /** Present only for runs executing a workflow step (enables report_step_result). */
  runId?: string;
  workflowRunId?: string;
  /** Present only for Reviewer steps on pull_request tasks (enables write_review_draft). */
  prReview?: boolean;
  /** Publish step (enables write_publish_draft). */
  publish?: boolean;
  /** Screenshots folder of a browser step (enables write_browser_report, Fase 27). */
  browserDir?: string;
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

function requireTask(taskId: string | undefined, ctx: RunContext): string {
  const id = taskId ?? ctx.taskId;
  if (!id) throw new Error(AGENT.missingTaskId);
  return id;
}

/**
 * Bare name of a screenshot the agent points at, which must be an image file directly inside `dir`.
 * The agent is not trusted: the path is resolved (not reduced to its base name) and symlinks are refused.
 */
function screenshotName(dir: string, path: string): string {
  const full = resolve(dir, path);
  const file = basename(full);
  try {
    // Real paths, because the same folder can be spelled through a link (/var on macOS).
    if (/\.(png|jpe?g)$/i.test(file) && realpathSync(dirname(full)) === realpathSync(dir) && lstatSync(full).isFile()) return file;
  } catch {
    // Missing or unreadable: rejected below.
  }
  throw new Error(AGENT.browserShotMissing(file));
}

/** Context Hub as an MCP server (SPEC §6.1). Same tools for every provider. */
export function createContextHubServer(store: ContextStore, memory: Memory, ctx: RunContext = {}, codeIndex?: CodeIndex): McpServer {
  const server = new McpServer({ name: 'context-hub', version: '0.1.0' });

  server.registerTool(
    'get_project_context',
    {
      annotations: { readOnlyHint: true },
      description: AGENT.tools.getProjectContext,
      inputSchema: { topic: z.string().optional().describe(AGENT.tools.getProjectContextTopic) },
    },
    async ({ topic }) => text(await store.getProjectContext(topic)),
  );

  server.registerTool(
    'search_memory',
    {
      annotations: { readOnlyHint: true },
      description: AGENT.tools.searchMemory,
      inputSchema: { query: z.string(), k: z.number().int().min(1).max(20).optional() },
    },
    async ({ query, k }) => {
      const hits = await memory.search(query, k ?? 5);
      if (!hits.length) return text(AGENT.replies.noResults);
      return text(hits.map((h, i) => `${i + 1}. [${h.source}] ${h.text}`).join('\n\n'));
    },
  );

  server.registerTool(
    'save_decision',
    {
      description: AGENT.tools.saveDecision,
      inputSchema: {
        title: z.string(),
        rationale: z.string(),
        files: z.array(z.string()).optional(),
        taskId: z.string().optional(),
      },
    },
    async ({ title, rationale, files, taskId }) => {
      const d = await store.saveDecision({ title, rationale, files, taskId: taskId ?? ctx.taskId, authorModel: ctx.model });
      return text(AGENT.replies.decisionSaved(d.id));
    },
  );

  server.registerTool(
    'get_handoff',
    {
      annotations: { readOnlyHint: true },
      description: AGENT.tools.getHandoff,
      inputSchema: { taskId: z.string().optional() },
    },
    async ({ taskId }) => {
      const h = store.getHandoff(requireTask(taskId, ctx));
      return text(h ? formatHandoff(h) : AGENT.replies.noHandoffs);
    },
  );

  server.registerTool(
    'write_handoff',
    {
      description: AGENT.tools.writeHandoff,
      inputSchema: {
        taskId: z.string().optional(),
        goal: z.string(),
        done: z.array(z.string()),
        pending: z.array(z.string()),
        files: z.array(z.string()),
        decisions: z.array(z.string()),
        // Agents send risks either as text or as a list.
        risks: z.union([z.string(), z.array(z.string())]).optional(),
      },
    },
    async ({ taskId, risks, ...rest }) => {
      const r = Array.isArray(risks) ? risks.join('; ') : risks;
      const h = await store.writeHandoff({ taskId: requireTask(taskId, ctx), ...rest, risks: r }, ctx.model);
      return text(AGENT.replies.handoffSaved(h.id));
    },
  );

  server.registerTool(
    'list_files_touched',
    {
      annotations: { readOnlyHint: true },
      description: AGENT.tools.listFilesTouched,
      inputSchema: { taskId: z.string().optional() },
    },
    async ({ taskId }) => {
      const files = store.listFilesTouched(requireTask(taskId, ctx));
      return text(files.length ? files.join('\n') : AGENT.replies.noFilesTouched);
    },
  );

  if (codeIndex) {
    const NOT_READY = AGENT.replies.indexNotReady;
    const ready = () => codeIndex.status().files > 0;
    const lines = (files: { path: string; symbols: string[]; doc?: string; outside?: boolean }[]) => files.map((f) => formatFileLine(f)).join('\n');

    server.registerTool(
      'key_files',
      {
        annotations: { readOnlyHint: true },
        description:
          AGENT.tools.keyFiles,
        inputSchema: {
          module: z.string().optional().describe(AGENT.tools.keyFilesModule),
          limit: z.number().int().min(1).max(50).optional(),
          includeTests: z.boolean().optional(),
        },
      },
      async ({ module, limit, includeTests }) => {
        if (!ready()) return text(NOT_READY);
        const mod = module ?? (ctx.taskId ? codeIndex.moduleOfTask(ctx.taskId) : undefined);
        const files = codeIndex.keyFiles({ module: mod, limit, includeTests });
        if (!files.length) return text(mod ? AGENT.replies.buildingNoFiles(mod) : AGENT.replies.noIndexedFiles);
        return text(`${mod ? AGENT.replies.keyFilesOf(mod) : AGENT.replies.keyFilesOfRepo}\n${lines(files)}`);
      },
    );

    server.registerTool(
      'find_files',
      {
        annotations: { readOnlyHint: true },
        description: AGENT.tools.findFiles,
        inputSchema: {
          query: z.string().describe(AGENT.tools.findFilesQuery),
          module: z.string().optional(),
          limit: z.number().int().min(1).max(50).optional(),
        },
      },
      async ({ query, module, limit }) => {
        if (!ready()) return text(NOT_READY);
        const files = codeIndex.findFiles(query, { module, limit });
        return text(files.length ? lines(files) : AGENT.replies.noResultsFor(query));
      },
    );

    server.registerTool(
      'related_files',
      {
        annotations: { readOnlyHint: true },
        description: AGENT.tools.relatedFiles,
        inputSchema: { path: z.string().describe(AGENT.tools.relatedFilesPath), limit: z.number().int().min(1).max(50).optional() },
      },
      async ({ path, limit }) => {
        if (!ready()) return text(NOT_READY);
        const r = codeIndex.relatedFiles(path, limit);
        if (!r.file) return text(AGENT.replies.notInIndex(path));
        const list = (xs: { path: string; module: string | null }[]) => (xs.length ? xs.map((x) => `- ${x.path}${x.module ? ` (${x.module})` : ''}`).join('\n') : `- ${AGENT.replies.none}`);
        return text(`${formatFileLine(r.file)}\n\n${AGENT.replies.imports}:\n${list(r.imports)}\n\n${AGENT.replies.importedBy}:\n${list(r.importedBy)}`);
      },
    );
  }

  if (ctx.workflowRunId && ctx.runId) {
    server.registerTool(
      'report_step_result',
      {
        description: AGENT.tools.reportStepResult,
        inputSchema: {
          ok: z.boolean(),
          reason: z.string().optional().describe(AGENT.tools.reportStepReason),
        },
      },
      async ({ ok, reason }) => {
        store.reportStepResult(ctx.runId!, ok, reason);
        return text(ok ? AGENT.replies.stepOk : AGENT.replies.stepFailed(reason));
      },
    );
  }

  if (ctx.prReview) {
    server.registerTool(
      'write_review_draft',
      {
        description: AGENT.tools.writeReviewDraft,
        inputSchema: {
          summary: z.string().describe(AGENT.tools.reviewSummary),
          comments: z
            .array(
              z.object({
                path: z.string().describe(AGENT.tools.reviewPath),
                line: z.number().int().min(1).describe(AGENT.tools.reviewLine),
                body: z.string().describe(AGENT.tools.reviewBody),
              }),
            )
            .default([]),
          taskId: z.string().optional(),
        },
      },
      async ({ summary, comments, taskId }) => {
        store.writeReviewDraft(requireTask(taskId, ctx), summary, comments, ctx.model);
        return text(AGENT.replies.reviewDraftSaved(comments.length));
      },
    );
  }

  if (ctx.publish) {
    server.registerTool(
      'write_publish_draft',
      {
        description: AGENT.tools.writePublishDraft,
        inputSchema: {
          title: z.string().trim().min(1).max(250).describe(AGENT.tools.publishTitle),
          body: z.string().max(60_000).describe(AGENT.tools.publishBody),
          commitMessage: z.string().trim().min(1).max(5000).describe(AGENT.tools.publishCommit),
          branch: z.string().trim().regex(/^[^\s~^:?*[\\+@-][^\s~^:?*[\\]*$/).max(200).describe(AGENT.tools.publishBranch),
        },
      },
      async (draft) => {
        store.writePublishDraft(requireTask(undefined, ctx), draft, ctx.model);
        return text(AGENT.replies.publishDraftSaved);
      },
    );
  }

  if (ctx.browserDir && ctx.runId) {
    const dir = ctx.browserDir;
    server.registerTool(
      'write_browser_report',
      {
        description: AGENT.tools.writeBrowserReport,
        inputSchema: {
          summary: z.string().max(2000),
          checks: z
            .array(
              z.object({
                criterion: z.string().min(1).max(300),
                result: z.enum(['pass', 'fail', 'blocked']),
                note: z.string().max(1000).optional().describe(AGENT.tools.browserNote),
                screenshot: z.string().optional().describe(AGENT.tools.browserScreenshot),
              }),
            )
            .min(1)
            .max(30),
        },
      },
      async ({ summary, checks }) => {
        // Only the name is kept, and it must be a file of this run.
        const saved = checks.map((c) => (c.screenshot ? { ...c, screenshot: screenshotName(dir, c.screenshot) } : c));
        store.writeBrowserReport(ctx.runId!, summary, saved);
        return text(AGENT.replies.browserReportSaved(saved.length));
      },
    );
  }

  return server;
}
