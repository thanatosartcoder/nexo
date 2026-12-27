import type { Paths, Widen } from '../es';

/** Lumi's getting-started checklist. Lazy namespace: loaded by loadNamespace('checklist') inside the panel chunk. */
export const checklist = {
  tag: 'Panel de Lumi',
  title: 'Primeros pasos',
  progress: '{n} de 6 pasos hechos',
  done: '¡Ya dominas Nexo!',
  hide: 'Ocultar',
  ai: { label: 'Conecta una IA', hint: 'Claude Code, Antigravity u OpenCode', go: 'Conectar' },
  repo: { label: 'Abre un repositorio', hint: 'Lo convierto en tu ciudad', go: 'Abrir' },
  task: { label: 'Crea tu primera tarea', hint: 'Yo elijo el modelo', go: 'Hacer' },
  merge: { label: 'Revisa un diff y fusiona', hint: 'Cuando llegue a Revisión', go: 'Ver' },
  flow: { label: 'Prueba un flujo', hint: 'Plan → código → tests → revisión', go: 'Abrir' },
  rule: { label: 'Añade una regla al Context Hub', hint: 'p. ej. «usa pnpm, no npm»', go: 'Añadir' },
} as const;

export type ChecklistMessages = Widen<typeof checklist>;
export type ChecklistKey = `checklist.${Paths<ChecklistMessages>}`;
