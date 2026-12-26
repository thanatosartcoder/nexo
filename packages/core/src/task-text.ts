/**
 * Task data Nexo writes for the person (titles and descriptions of tasks it creates on its own).
 * Like flow templates (spec §4.3), it is created in the UI language at that moment and is then
 * the person's data: it is never re-translated. Agents read it as the task text.
 */
export type TaskLocale = 'es' | 'en';

interface TaskText {
  ticketSource: (url: string) => string;
  prDescription: (a: { number: number; author?: string; base: string; head: string; url: string; forkPoint?: string }) => string;
  commitTitle: (sha: string, subject: string) => string;
  commitDescription: (a: { sha: string; branch: string; subject: string; body: string; files: string[] }) => string;
  ciTitle: (workflow: string, branch: string) => string;
  ciDescription: (a: { branch: string; sha: string; url: string; tail?: string }) => string;
}

const join = (parts: string[]) => parts.filter(Boolean).join('\n\n');
const fileList = (files: string[]) => files.slice(0, 30).map((f) => `- ${f}`).join('\n');

export const TASK_TEXT: Record<TaskLocale, TaskText> = {
  es: {
    ticketSource: (url) => `Origen: ${url}`,
    prDescription: (a) =>
      [
        `Pull request #${a.number}${a.author ? ` de @${a.author}` : ''}: ${a.base} ← ${a.head}.`,
        a.url,
        '',
        'El worktree de esta tarea es el código del PR.',
        a.forkPoint
          ? `Sus cambios: \`git diff ${a.forkPoint.slice(0, 12)}\` (y \`git log ${a.forkPoint.slice(0, 12)}..HEAD\` para los commits).`
          : `Compara con la rama ${a.base} para ver sus cambios.`,
      ].join('\n'),
    commitTitle: (sha, subject) => `Commit ${sha}: ${subject || 'sin mensaje'}`,
    commitDescription: (a) =>
      join([
        `Commit \`${a.sha}\` en \`${a.branch}\`: ${a.subject}`,
        a.body,
        a.files.length ? `Archivos modificados:\n${fileList(a.files)}` : '',
      ]),
    ciTitle: (workflow, branch) => `CI falló: ${workflow} en ${branch}`,
    ciDescription: (a) =>
      join([
        `CI falló en \`${a.branch}\` (commit \`${a.sha}\`).`,
        a.url,
        a.tail ? `Últimas líneas del fallo:\n\`\`\`\n${a.tail}\n\`\`\`` : '',
      ]),
  },
  en: {
    ticketSource: (url) => `Source: ${url}`,
    prDescription: (a) =>
      [
        `Pull request #${a.number}${a.author ? ` by @${a.author}` : ''}: ${a.base} ← ${a.head}.`,
        a.url,
        '',
        "This task's worktree is the PR's code.",
        a.forkPoint
          ? `Its changes: \`git diff ${a.forkPoint.slice(0, 12)}\` (and \`git log ${a.forkPoint.slice(0, 12)}..HEAD\` for the commits).`
          : `Compare with branch ${a.base} to see its changes.`,
      ].join('\n'),
    commitTitle: (sha, subject) => `Commit ${sha}: ${subject || 'no message'}`,
    commitDescription: (a) =>
      join([
        `Commit \`${a.sha}\` on \`${a.branch}\`: ${a.subject}`,
        a.body,
        a.files.length ? `Changed files:\n${fileList(a.files)}` : '',
      ]),
    ciTitle: (workflow, branch) => `CI failed: ${workflow} on ${branch}`,
    ciDescription: (a) =>
      join([
        `CI failed on \`${a.branch}\` (commit \`${a.sha}\`).`,
        a.url,
        a.tail ? `Last lines of the failure:\n\`\`\`\n${a.tail}\n\`\`\`` : '',
      ]),
  },
};
