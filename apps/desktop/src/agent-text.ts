/**
 * Text Nexo writes for agents from the desktop. It is always English, whatever the UI language;
 * what the person wrote (task titles, comment bodies, file paths) is interpolated untouched.
 */
export const AGENT_DIFF = {
  intro: (title: string): string => `Apply the following review fixes in the current worktree of the task "${title}":`,
  outro: 'Keep the rest of the changes intact and run the relevant checks when you finish.',
};

/** `bullets` is the pre-formatted list of the person's inline comments. */
export function diffCommentsPrompt(title: string, bullets: string): string {
  return [AGENT_DIFF.intro(title), '', bullets, '', AGENT_DIFF.outro].join('\n');
}
