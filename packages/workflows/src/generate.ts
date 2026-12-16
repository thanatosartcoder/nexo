import { ROLES } from './schema';
import { TEMPLATES } from './templates';
import { flowToYaml } from './parse';

/** JSON schema for the cheap model's structured output; zod validates the result afterwards. */
export const GENERATE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    trigger: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['manual', 'task_level_gte', 'schedule', 'pull_request'] },
        level: { type: 'integer', minimum: 1, maximum: 5 },
        cron: { type: 'string' },
        task: { type: 'string' },
      },
      required: ['type'],
    },
    budget: { type: 'object', properties: { tokens: { type: 'integer' } }, required: ['tokens'] },
    steps: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', enum: ROLES.filter((r) => r !== 'arena') },
          name: { type: 'string' },
          model: { type: 'string' },
          fallback: { type: 'string' },
          instructions: { type: 'string' },
          maxTokens: { type: 'integer' },
        },
        required: ['role', 'model'],
      },
    },
  },
  required: ['name', 'steps'],
} as const;

export function generatePrompt(description: string, models: { id: string; label: string }[]): string {
  return [
    'Diseña un flujo de trabajo de agentes de programación para Hub IA a partir de la descripción del usuario.',
    'Cada paso lo ejecuta un agente en el mismo worktree y le pasa el contexto al siguiente.',
    `Roles: planner (plan por archivos, sin código), investigator (encuentra la causa), implementer (escribe el código), reviewer (revisa el diff), tester (tests), docs (documentación), custom (necesita instructions).`,
    `Modelos disponibles (usa solo estos ids): ${models.map((m) => `${m.id} (${m.label})`).join(', ')}.`,
    'Reglas: los pasos baratos (tests simples, docs) usan modelos ligeros; planificar y revisar, modelos fuertes. Haz que el reviewer sea de otro proveedor que el implementer. Pon un fallback de otro proveedor en cada paso. Trigger manual salvo que la descripción pida otra cosa (schedule usa cron de 5 campos y task = título de la tarea que crea). Nombre corto en español. Instrucciones breves, en español.',
    '',
    'Ejemplo de flujo válido:',
    flowToYaml(TEMPLATES['feature-completa']!),
    '',
    `Descripción del usuario: ${description}`,
  ].join('\n');
}

/** Pull the flow object out of whatever the model returned (object, JSON string, or prose with JSON). */
export function extractFlowObject(output: unknown): unknown {
  if (output && typeof output === 'object') return output;
  if (typeof output !== 'string') return undefined;
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(output.slice(start, end + 1));
  } catch {
    return undefined;
  }
}
