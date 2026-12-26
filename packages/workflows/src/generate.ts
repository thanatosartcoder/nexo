import { ROLES } from './schema';
import { templates } from './templates';
import { GENERATE_PROMPT_EN, type ReplyLanguage } from './agent-text';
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

/** `replyLanguage` is the UI language: the flow name and step instructions are text the person reads. */
export function generatePrompt(description: string, models: { id: string; label: string }[], replyLanguage: ReplyLanguage = 'es'): string {
  return [
    GENERATE_PROMPT_EN.intro,
    GENERATE_PROMPT_EN.steps,
    GENERATE_PROMPT_EN.roles,
    GENERATE_PROMPT_EN.models(models.map((m) => `${m.id} (${m.label})`).join(', ')),
    GENERATE_PROMPT_EN.rules(replyLanguage),
    '',
    GENERATE_PROMPT_EN.example,
    flowToYaml(templates(replyLanguage)['feature-completa']!),
    '',
    GENERATE_PROMPT_EN.description(description),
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
