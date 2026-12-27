import type { WelcomeMessages } from './welcome.es';

/** English welcome namespace: `satisfies` makes a missing or extra key a typecheck error. */
export const welcome = {
  lumi: 'Lumi, your assistant',
  hello: {
    tag: 'Nexo · first time',
    title: 'Hi, I’m Lumi.',
    body: 'I coordinate your AI agents: I split up the work, share the context and only ping you about what matters.',
  },
  features: {
    tag: 'What you can do',
    title: 'Everything Nexo does',
    city: {
      title: 'Your code as a city',
      body: 'Every module is a building and the streets are its imports. Watch where each agent is working live, and step into a building to see its Blueprint.',
      chips: 'Map layers|X-ray|Blueprint',
    },
    worktrees: {
      title: 'Every task in its own worktree',
      body: 'Agents work in parallel, each on its own branch. You review the diff and decide: merge or discard.',
      chips: 'Kanban|IDE-style diff|Terminal',
    },
    router: {
      title: 'Make the most of your quota',
      body: 'I pick the model based on how hard the task is and how much quota you have left. If a subscription runs out, the task hands the baton to another one with all its context.',
      chips: 'Router|Baton pass|Priority',
    },
    context: {
      title: 'One context for everyone',
      body: 'Rules, prompts and decisions live in the Context Hub. Every agent reads them, so you never repeat yourself.',
      chips: 'Rules|Prompts with variables|MCP',
    },
    flows: {
      title: 'Multi-step flows',
      body: 'Chain planning, code, tests and review. Start from a template or let me build a flow tailored to your repo.',
      chips: 'Templates|Tailored',
    },
    tickets: {
      title: 'Tickets, PRs and CI',
      body: 'Paste a Jira, GitHub Issues or Linear link and I turn it into a task. I’ll also let you know when a PR’s CI fails.',
      chips: 'Jira|GitHub|Linear',
    },
  },
  ais: {
    tag: 'Your AIs',
    title: 'Your AIs',
    body: 'I found these on your machine. Each one lights up a tentacle.',
    none: 'I can’t find any yet. Connect at least one to get started.',
    connect: 'Connect an AI',
    local: 'Local AI',
  },
  repo: {
    tag: 'Your project',
    title: 'Your first project',
    body: 'Pick the folder of a git repository and I’ll build your city.',
    pick: 'Choose folder…',
    have: 'I’ve already got {name}. Let’s keep going.',
  },
  quick: {
    tag: 'Quick settings',
    title: 'Make it yours',
    theme: 'Your theme',
    language: 'Language',
    langEs: 'Español',
    langEn: 'English',
    notify: 'Let me know when',
    notif: {
      workflowFinished: 'A flow finishes',
      approvalPending: 'I need your approval',
      quotaExhausted: 'A quota runs out',
      prOrCi: 'A PR or CI fails',
    },
    extras: 'Extras',
    shortcut: 'Capture shortcut {shortcut}',
    quota: 'Claude quota monitor',
  },
  first: {
    tag: 'First step',
    title: 'You’re all set',
    body: 'Create your first task whenever you like: I’ll pick the model and keep you posted on what matters. I’ll be in my corner if you need me.',
  },
  done: 'Done',
  skip: 'Skip',
  back: 'Back',
  next: 'Next',
  progress: 'Step {n} of {total}',
} satisfies WelcomeMessages;
