import type { EnMessages } from './dict';

/** English dictionary. Partial until batch 6; missing keys fall back to Spanish. */
export const en: EnMessages = {
  common: {
    justNow: 'just now',
    cancel: 'Cancel',
    close: 'Close',
    save: 'Save',
    undo: 'Undo',
  },
  settings: {
    language: {
      hint: 'Applies right away across the app and the tray.',
      loadFailed: 'Could not load the language. Try again.',
    },
  },
  toasts: {
    handoffReady: 'Handoff ready. The next agent starts with the Context Hub context.',
    flowGenerated: 'Flow generated with {model}. Review it and save it.',
    flowGeneratedFrom: 'Flow generated from {source} with {model}. Review it and save it.',
    warningsSuffix: ' Warnings: {warnings}',
    testsFailedTitle: 'Failing tests',
    githubActivityTitle: 'GitHub activity',
    permissionTitle: 'Command permission',
    permissionBody: '"{title}" wants to run: {command}',
    workflowFinished: 'Flow finished: review the changes and merge.',
    viewChanges: 'View changes',
    workflowFinishedTitle: 'Flow finished',
    workflowFinishedInModule: '"{slug}" finished in {module}. Review the changes.',
    workflowFinishedInRepo: '"{slug}" finished in the repo. Review the changes.',
    achievementUnlocked: 'Achievement unlocked: {name}. Its reward is already equipped on the map.',
    approvalPendingTitle: 'Approval pending',
    approvalPendingBody: '"{name}" is waiting for your approval.',
    quotaExhaustedTitle: 'Quota exhausted',
    quotaExhaustedBody: '{name} ({window}) reached 100%.',
    quotaRecoveredTitle: 'Quota recovered',
    quotaRecoveredBody: '{name} has quota again for the waiting work.',
    switchConfirmed: 'Now on {label}. The context traveled through the Context Hub.',
    switchConfirmedPlain: 'Provider changed.',
    switchUndone: 'Switch undone. The task went back to its original model.',
    pathCopied: 'Path copied to the clipboard: {path}',
    worktreeAt: 'Worktree at: {path}',
  },
};
