import type { FlowInput } from './schema';

/**
 * Built-in library (SPEC §9.4). Models follow the agreed assignment table:
 * Carbon/Opus for planning, Neon/Sonnet for implementing, a different provider
 * reviews on purpose, Hydrogen/Haiku for cheap steps.
 */
export const TEMPLATES: Record<string, FlowInput> = {
  'feature-completa': {
    name: 'Feature completa',
    description: 'Planifica, implementa, revisa con otro proveedor y prueba.',
    trigger: { type: 'manual' },
    budget: { tokens: 400_000 },
    steps: [
      {
        role: 'planner',
        model: 'gemini-4-carbon',
        fallback: 'claude-opus-5-5',
        instructions: 'Lee el contexto y propone un plan por archivos.',
        mcp: ['context-hub', 'filesystem'],
      },
      { role: 'implementer', model: 'gemini-4-neon', fallback: 'claude-sonnet-5-5', maxTokens: 200_000 },
      { role: 'reviewer', model: 'claude-sonnet-5-5', fallback: 'gemini-4-neon' },
      { role: 'tester', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
    ],
  },
  'bugfix-rapido': {
    name: 'Bugfix rápido',
    description: 'Investiga la causa, la corrige y deja un test que lo cubra.',
    trigger: { type: 'manual' },
    budget: { tokens: 250_000 },
    steps: [
      {
        role: 'investigator',
        model: 'gemini-4-neon',
        fallback: 'claude-sonnet-5-5',
        instructions: 'Reproduce el error y encuentra la causa raíz antes de tocar código.',
      },
      { role: 'implementer', model: 'gemini-4-neon', fallback: 'claude-sonnet-5-5', maxTokens: 80_000 },
      { role: 'tester', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
    ],
  },
  'refactor-seguro': {
    name: 'Refactor seguro',
    description: 'Fija el comportamiento con tests, refactoriza y revisa que nada cambió.',
    trigger: { type: 'manual' },
    budget: { tokens: 450_000 },
    steps: [
      {
        role: 'tester',
        name: 'Tests de caracterización',
        model: 'gemini-4-hydrogen',
        fallback: 'claude-haiku-5-5',
        instructions: 'Antes de refactorizar, escribe tests que fijen el comportamiento actual. No cambies código de producción.',
      },
      { role: 'planner', model: 'gemini-4-carbon', fallback: 'claude-opus-5-5' },
      { role: 'implementer', model: 'gemini-4-neon', fallback: 'claude-sonnet-5-5', maxTokens: 180_000 },
      { role: 'reviewer', model: 'claude-sonnet-5-5', fallback: 'gemini-4-carbon' },
      { role: 'tester', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
    ],
  },
  'revision-cruzada-pr': {
    name: 'Revisión cruzada de PR',
    description: 'Dos proveedores revisan los cambios del worktree y uno documenta.',
    trigger: { type: 'manual' },
    budget: { tokens: 160_000 },
    steps: [
      { role: 'reviewer', name: 'Revisión Claude', model: 'claude-sonnet-5-5', fallback: 'claude-haiku-5-5' },
      { role: 'reviewer', name: 'Revisión Gemini', model: 'gemini-4-neon', fallback: 'gemini-4-hydrogen' },
      { role: 'docs', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
    ],
  },
};

/**
 * Unlocked by the "Arquitecto" achievement (SPEC §11.3): a careful flow with a
 * cross-provider plan, two reviews and docs. Shown only while its cosmetic is equipped.
 */
export const EXCLUSIVE_TEMPLATES: Record<string, Record<string, unknown>> = {
  'obra-maestra': {
    name: 'Obra maestra',
    description: 'Plan revisado por otro proveedor, implementación, dos revisiones cruzadas, tests y documentación.',
    trigger: { type: 'manual' },
    budget: { tokens: 700_000, onExceed: 'fallback' },
    steps: [
      { role: 'planner', model: 'claude-opus-5-5', fallback: 'gemini-4-carbon' },
      {
        role: 'reviewer',
        name: 'Revisión del plan',
        model: 'gemini-4-carbon',
        fallback: 'claude-sonnet-5-5',
        instructions: 'Revisa el plan del paso anterior antes de escribir código: riesgos, casos borde y lo que falta. No modifiques archivos.',
      },
      { role: 'implementer', model: 'gemini-4-neon', fallback: 'claude-sonnet-5-5', maxTokens: 250_000 },
      { role: 'reviewer', name: 'Revisión Claude', model: 'claude-sonnet-5-5', fallback: 'gemini-4-carbon' },
      { role: 'tester', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
      { role: 'docs', model: 'gemini-4-hydrogen', fallback: 'claude-haiku-5-5' },
    ],
  },
};
