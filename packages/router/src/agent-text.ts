/**
 * Text Nexo writes for agents. It is always English, whatever the UI language;
 * what the person wrote (task titles and details) is interpolated untouched.
 * The reason labels come back to the UI, so the reply language follows the UI locale.
 */

export type ReplyLanguage = 'es' | 'en';

const LANGUAGE_NAME: Record<ReplyLanguage, string> = { es: 'Spanish', en: 'English' };

const REASON_EXAMPLES: Record<ReplyLanguage, string> = {
  es: '"toca autenticaci\u00f3n", "feature normal", "varios m\u00f3dulos"',
  en: '"touches authentication", "regular feature", "several modules"',
};

export const AGENT = {
  classifyIntro: 'Classify the complexity of this programming task to choose which model handles it.',
  classifyScale:
    'Scale: 1 = rename/docs, 2 = simple tests or tweaks, 3 = regular feature, 4 = architecture, large refactor or hard bug, 5 = whole-system change.',
  classifyHeuristic: (level: number, reasons: string[]): string => `The heuristics suggest level ${level} (${reasons.join('; ')}).`,
  classifyReasons: (lang: ReplyLanguage): string =>
    `Give at most 3 reasons in ${LANGUAGE_NAME[lang]}, each 2 to 5 words, lowercase and without a trailing period, as labels (e.g. ${REASON_EXAMPLES[lang]}). Estimate the tokens an agent will spend.`,
  classifyTask: (title: string): string => `Task: ${title}`,
  classifyDetail: (description: string): string => `Detail: ${description}`,
} as const;
