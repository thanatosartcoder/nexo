/**
 * Text Nexo writes for agents. It is always English, whatever the UI language;
 * the module names come back to the UI, so they are requested in the UI language.
 */

export type ReplyLanguage = 'es' | 'en';

const LANGUAGE_NAME: Record<ReplyLanguage, string> = { es: 'Spanish', en: 'English' };

export const AGENT = {
  languageName: (lang: ReplyLanguage): string => LANGUAGE_NAME[lang],

  treeHeader: 'Folders with code (path: files):',
  subScope: (scopeName: string): string => `Building / module to organize internally: ${scopeName}`,
  subPathsCovered: (paths: string[]): string => `Paths it covers: ${paths.join(', ')}`,
  subHeader: 'Subfolders with code (path relative to the repo: files):',

  cityIntro: 'You are a software architect organizing a visual map of modules (buildings) for this repository.',
  cityTask: 'From the folder tree, return ONLY a JSON object `{ "modules": [{ "name": "...", "paths": ["..."] }] }`.',
  rules: 'Rules:',
  cityCount:
    '- Create between 6 and 24 well-balanced modules (fewer if the repo is small). Do not collapse everything into 3-4 giant towers or create 50 micro-modules.',
  cityGrouping:
    '- Group related folders of the same functional domain into one module when it makes sense (for example Domain/Invoices + Http/Invoices -> "Invoices"), or split large domains into their real submodules.',
  cityPaths:
    '- Each path in `paths` MUST exist exactly in the given tree (folder prefix relative to the repo, no glob and no trailing slash).',
  cityNames: (lang: ReplyLanguage): string =>
    `- Short, clear, unique names in ${LANGUAGE_NAME[lang]} (1-3 words, max 28 characters), without redundant prefixes such as "src/".`,
  cityOmit: '- Omit test, vendor, node_modules, storage or migration folders, unless the repo has only those.',

  subIntro: (scopeName: string): string =>
    `You are a software architect organizing the inside of the module "${scopeName}" into clear, navigable sub-buildings.`,
  subTask: 'From the given subfolders, return ONLY a JSON object `{ "modules": [{ "name": "...", "paths": ["..."] }] }`.',
  subCount: '- Create between 2 and 16 well-balanced sub-modules inside this building.',
  subGrouping:
    '- Group related folders (for example views + styles + components of the same area, or layers of the same sub-domain) when it makes sense.',
  subPaths:
    '- Each path in `paths` MUST belong to the paths given in the listing (exact prefix relative to the repo, no glob and no trailing slash).',
  subNames: (lang: ReplyLanguage): string =>
    `- Short, clear, unique names in ${LANGUAGE_NAME[lang]} (1-3 words, max 28 characters), without repeating the parent module's name.`,
} as const;
