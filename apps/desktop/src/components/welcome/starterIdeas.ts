import type { Building, LanguageSlice } from '@hub/shared';
import type { WelcomeKey } from '../../i18n/ns/welcome.es';
import { buildingSize } from '../../state/lumiExplore';

type Params = Record<string, string | number>;
type Translate = (key: WelcomeKey, params?: Params) => string;

export interface StarterIdea {
  /** Card title. */
  key: WelcomeKey;
  params?: Params;
  /** Card subtitle (same params). */
  hint: WelcomeKey;
  /** What the card writes into #new-task, already in the active language. */
  prompt: string;
}

interface IdeaInput {
  projectName: string;
  buildings: Building[];
  repoLanguages?: LanguageSlice[];
  detectedTestCommand?: string;
}

type Kind = 'arch' | 'tests' | 'lint' | 'readme';

const size = (b: Building): number => b.loc ?? buildingSize(b);
const biggest = (xs: Building[]): Building | undefined => xs.reduce<Building | undefined>((m, x) => (!m || size(x) > size(m) ? x : m), undefined);

/**
 * The module that most needs tests. With per-module counts (Building.testFiles), the biggest one with code and no
 * test files; without them, the biggest module, but only when the repo has no test command at all.
 */
function untested(s: IdeaInput): { module: string; measured: boolean } | undefined {
  if (s.buildings.some((b) => b.testFiles !== undefined)) {
    const big = biggest(s.buildings.filter((b) => b.testFiles === 0 && (b.codeFiles ?? 1) > 0));
    return big && { module: big.module, measured: true };
  }
  if (s.detectedTestCommand) return undefined;
  const big = biggest(s.buildings);
  return big && { module: big.module, measured: false };
}

/**
 * Three first-task ideas for the repo (spec §13.2 step 6): explain the architecture; add tests to a big untested
 * module when there is one; then a short task (linter when a code language was detected, else the README), topped
 * up with the other one so there are always three.
 */
export function starterIdeas(s: IdeaInput, t: Translate): StarterIdea[] {
  const idea = (kind: Kind, params?: Params, hint: WelcomeKey = `welcome.first.ideas.${kind}.hint`): StarterIdea => ({
    key: `welcome.first.ideas.${kind}.title`,
    ...(params ? { params } : {}),
    hint,
    prompt: t(`welcome.first.ideas.${kind}.prompt`, params),
  });
  const out = [idea('arch', { name: s.projectName || t('welcome.first.thisRepo') })];
  const gap = untested(s);
  if (gap) out.push(idea('tests', { module: gap.module }, gap.measured ? 'welcome.first.ideas.tests.hint' : 'welcome.first.ideas.tests.hintNoCmd'));
  // The short task the repo suggests comes first when only one fits; shown, the linter card reads before the README.
  const hasCode = s.buildings.length > 0 && (s.repoLanguages?.length ?? 0) > 0;
  const short: Kind[] = hasCode ? ['lint', 'readme'] : ['readme', 'lint'];
  const picked = short.slice(0, 3 - out.length).sort((a, b) => (a === 'lint' ? -1 : b === 'lint' ? 1 : 0));
  return [...out, ...picked.map((k) => idea(k))];
}
