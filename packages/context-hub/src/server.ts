import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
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
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

function requireTask(taskId: string | undefined, ctx: RunContext): string {
  const id = taskId ?? ctx.taskId;
  if (!id) throw new Error('Falta taskId (no viene en la llamada ni en el entorno de la ejecución).');
  return id;
}

/** Context Hub as an MCP server (SPEC §6.1). Same tools for every provider. */
export function createContextHubServer(store: ContextStore, memory: Memory, ctx: RunContext = {}): McpServer {
  const server = new McpServer({ name: 'context-hub', version: '0.1.0' });

  server.registerTool(
    'get_project_context',
    {
      annotations: { readOnlyHint: true },
      description: 'Resumen del proyecto, convenciones y decisiones relevantes. Llámalo al empezar.',
      inputSchema: { topic: z.string().optional().describe('Tema para traer memoria relacionada') },
    },
    async ({ topic }) => text(await store.getProjectContext(topic)),
  );

  server.registerTool(
    'search_memory',
    {
      annotations: { readOnlyHint: true },
      description: 'Búsqueda híbrida (palabras clave + semántica) en decisiones, traspasos y contexto del proyecto.',
      inputSchema: { query: z.string(), k: z.number().int().min(1).max(20).optional() },
    },
    async ({ query, k }) => {
      const hits = await memory.search(query, k ?? 5);
      if (!hits.length) return text('Sin resultados.');
      return text(hits.map((h, i) => `${i + 1}. [${h.source}] ${h.text}`).join('\n\n'));
    },
  );

  server.registerTool(
    'save_decision',
    {
      description: 'Registra una decisión técnica para que la vean todos los agentes.',
      inputSchema: {
        title: z.string(),
        rationale: z.string(),
        files: z.array(z.string()).optional(),
        taskId: z.string().optional(),
      },
    },
    async ({ title, rationale, files, taskId }) => {
      const d = await store.saveDecision({ title, rationale, files, taskId: taskId ?? ctx.taskId, authorModel: ctx.model });
      return text(`Decisión guardada (${d.id}).`);
    },
  );

  server.registerTool(
    'get_handoff',
    {
      annotations: { readOnlyHint: true },
      description: 'Lee el traspaso más reciente de una tarea.',
      inputSchema: { taskId: z.string().optional() },
    },
    async ({ taskId }) => {
      const h = store.getHandoff(requireTask(taskId, ctx));
      return text(h ? formatHandoff(h) : 'No hay traspasos para esta tarea.');
    },
  );

  server.registerTool(
    'write_handoff',
    {
      description: 'Escribe el traspaso al pausar o al pasar la tarea a otro agente: objetivo, hecho, pendiente, archivos, decisiones.',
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
      return text(`Traspaso guardado (${h.id}).`);
    },
  );

  server.registerTool(
    'list_files_touched',
    {
      annotations: { readOnlyHint: true },
      description: 'Archivos modificados en la tarea.',
      inputSchema: { taskId: z.string().optional() },
    },
    async ({ taskId }) => {
      const files = store.listFilesTouched(requireTask(taskId, ctx));
      return text(files.length ? files.join('\n') : 'Ningún archivo modificado todavía.');
    },
  );

  if (ctx.workflowRunId && ctx.runId) {
    server.registerTool(
      'report_step_result',
      {
        description: 'Informa el resultado del paso actual del flujo (ok: false activa el reintento onFail si está configurado).',
        inputSchema: {
          ok: z.boolean(),
          reason: z.string().optional().describe('Motivo del fallo o resumen breve'),
        },
      },
      async ({ ok, reason }) => {
        store.reportStepResult(ctx.runId!, ok, reason);
        return text(ok ? 'Resultado del paso registrado: ok.' : `Fallo del paso registrado${reason ? `: ${reason}` : '.'}`);
      },
    );
  }

  if (ctx.prReview) {
    server.registerTool(
      'write_review_draft',
      {
        description: 'Guarda un borrador local de revisión de PR (resumen + comentarios por archivo y línea). Nunca se publica en GitHub.',
        inputSchema: {
          summary: z.string().describe('Resumen general de la revisión'),
          comments: z
            .array(
              z.object({
                path: z.string().describe('Ruta relativa del archivo'),
                line: z.number().int().min(1).describe('Número de línea'),
                body: z.string().describe('Comentario de revisión'),
              }),
            )
            .default([]),
          taskId: z.string().optional(),
        },
      },
      async ({ summary, comments, taskId }) => {
        store.writeReviewDraft(requireTask(taskId, ctx), summary, comments, ctx.model);
        return text(`Borrador local de revisión guardado (${comments.length} comentarios). Nada se publicó en GitHub.`);
      },
    );
  }

  return server;
}
