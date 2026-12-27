import type { ChecklistMessages } from './checklist.es';

/** English checklist namespace: `satisfies` makes a missing or extra key a typecheck error. */
export const checklist = {
  tag: 'Lumi panel',
  title: 'Getting started',
  progress: '{n} of 6 steps done',
  done: 'You have mastered Nexo!',
  hide: 'Hide',
  ai: { label: 'Connect an AI', hint: 'Claude Code, Antigravity or OpenCode', go: 'Connect' },
  repo: { label: 'Open a repository', hint: 'I turn it into your city', go: 'Open' },
  task: { label: 'Create your first task', hint: 'I pick the model', go: 'Do it' },
  merge: { label: 'Review a diff and merge', hint: 'Once it reaches Review', go: 'View' },
  flow: { label: 'Try a flow', hint: 'Plan → code → tests → review', go: 'Open' },
  rule: { label: 'Add a rule to the Context Hub', hint: 'e.g. “use pnpm, not npm”', go: 'Add' },
} satisfies ChecklistMessages;
