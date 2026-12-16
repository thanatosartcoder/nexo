import type { Building, ModelRef, QuotaWindow, Task } from '@hub/shared';

export const MODELS = {
  opus: { provider: 'claude', model: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  sonnet: { provider: 'claude', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  haiku: { provider: 'claude', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  // Gemini 4 IDs are placeholders until verified against the real CLI (SPEC §5.2).
  neon: { provider: 'gemini', model: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  carbon: { provider: 'gemini', model: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
  argon: { provider: 'gemini', model: 'gemini-4-argon', label: 'Gemini 4 Argon' },
  hydrogen: { provider: 'gemini', model: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
} satisfies Record<string, ModelRef>;

export function initialTasks(): Task[] {
  return [
    { id: 't1', title: 'Refactor del módulo de pagos', level: 4, status: 'running', module: 'pagos', model: MODELS.carbon, tokens: 84_200 },
    { id: 't2', title: 'Validar formulario de reservas', level: 3, status: 'running', module: 'reservas', model: MODELS.sonnet, tokens: 41_900 },
    { id: 't3', title: 'Tests del servicio de usuarios', level: 2, status: 'running', module: 'usuarios', model: MODELS.hydrogen, tokens: 12_300 },
    { id: 't4', title: 'Plantillas de correo', level: 1, status: 'review', module: 'notificaciones', model: MODELS.haiku, tokens: 6_800 },
    { id: 't5', title: 'Exportar reportes a CSV', level: 3, status: 'todo', module: 'reportes', model: MODELS.neon, tokens: 0, workflowSlug: 'feature-completa' },
    { id: 't6', title: 'Rotar llaves del gateway', level: 2, status: 'todo', module: 'gateway', model: MODELS.neon, tokens: 0 },
    { id: 't7', title: 'Documentar flujo de login', level: 1, status: 'done', module: 'auth', model: MODELS.hydrogen, tokens: 4_100 },
  ];
}

function b(
  module: string,
  x: number,
  y: number,
  w: number,
  d: number,
  baseHeight: number,
  churn30d: number,
): Building {
  return { module, position: { x, y }, footprint: { w, d }, baseHeight, floorsEarned: 0, churn30d, activeAgents: [] };
}

export function initialBuildings(): Building[] {
  const list = [
    b('pagos', -4, -4, 2, 2, 6.2, 48),
    b('gateway', 0, -5, 2, 2, 4.4, 12),
    b('auth', 4, -4.5, 2, 2, 4.2, 6),
    b('usuarios', 5, 0.5, 2.2, 2.2, 4.6, 30),
    b('reservas', 0, 0, 2.6, 2.4, 3.6, 36),
    b('notificaciones', -5, 0.5, 2, 2, 2.4, 18),
    b('reportes', 3, 4.5, 2, 2, 2.2, 22),
    b('admin', -0.8, 4.8, 2.4, 1.8, 1.6, 4),
  ];
  const agents: Record<string, Building['activeAgents']> = {
    pagos: [
      { runId: 'r1', provider: 'gemini', model: 'gemini-4-carbon', role: 'implementer', file: 'src/pagos/checkout.service.ts' },
      { runId: 'r1b', provider: 'gemini', model: 'gemini-4-carbon', role: 'implementer', file: 'src/pagos/refunds.ts' },
    ],
    reservas: [
      { runId: 'r2', provider: 'claude', model: 'claude-sonnet-5-5', role: 'implementer', file: 'src/reservas/form.schema.ts' },
      { runId: 'r2b', provider: 'claude', model: 'claude-sonnet-5-5', role: 'implementer', file: 'src/reservas/ReservaForm.tsx' },
    ],
    usuarios: [{ runId: 'r3', provider: 'gemini', model: 'gemini-4-hydrogen', role: 'tester', file: 'src/usuarios/usuarios.spec.ts' }],
    notificaciones: [{ runId: 'r4', provider: 'claude', model: 'claude-haiku-5-5', role: 'reviewer', file: 'templates/bienvenida.mjml' }],
  };
  for (const bld of list) bld.activeAgents = agents[bld.module] ?? [];
  return list;
}

export function initialQuotas(now: Date): QuotaWindow[] {
  const inH = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
  return [
    { provider: 'claude', model: 'claude-opus-5-5', window: '5h', usedPct: 71, resetsAt: inH(1.6), source: 'estimated' },
    { provider: 'claude', model: 'claude-opus-5-5', window: '7d', usedPct: 48, resetsAt: inH(70), source: 'estimated' },
    { provider: 'claude', model: 'claude-sonnet-5-5', window: '5h', usedPct: 62, resetsAt: inH(1.6), source: 'estimated' },
    { provider: 'claude', model: 'claude-sonnet-5-5', window: '7d', usedPct: 39, resetsAt: inH(70), source: 'estimated' },
    { provider: 'gemini', model: 'gemini-4-neon', window: '5h', usedPct: 34, resetsAt: inH(3.1), source: 'estimated' },
    { provider: 'gemini', model: 'gemini-4-neon', window: '7d', usedPct: 22, resetsAt: inH(110), source: 'estimated' },
    { provider: 'gemini', model: 'gemini-4-carbon', window: '5h', usedPct: 51, resetsAt: inH(3.1), source: 'estimated' },
    { provider: 'gemini', model: 'gemini-4-carbon', window: '7d', usedPct: 30, resetsAt: inH(110), source: 'estimated' },
  ];
}
