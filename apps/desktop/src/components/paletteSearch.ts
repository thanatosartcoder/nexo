import {
  BrainCircuit,
  FolderGit2,
  Gauge,
  GitPullRequest,
  ListTodo,
  Map as MapIcon,
  Route,
  Settings,
  Trophy,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { bothLanguages, t, type MessageKey } from '../i18n';
import type { Section } from '../state/store';

export type PaletteGroup = 'recent' | 'actions' | 'sections' | 'tasks' | 'flows' | 'prompts' | 'rules' | 'worktrees' | 'pullRequests';

export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: LucideIcon;
  run: () => void;
}

export const GROUP_LABEL: Record<PaletteGroup, MessageKey> = {
  recent: 'palette.group.recent',
  actions: 'palette.group.actions',
  sections: 'palette.group.sections',
  tasks: 'palette.group.tasks',
  flows: 'palette.group.flows',
  prompts: 'palette.group.prompts',
  rules: 'palette.group.rules',
  worktrees: 'palette.group.worktrees',
  pullRequests: 'palette.group.pullRequests',
};

// Search synonyms live in the dictionaries (palette.keywords.*): bothLanguages() matches them in Spanish and English.
export const SECTIONS: { id: Section; label: MessageKey; keywords: MessageKey; icon: LucideIcon }[] = [
  { id: 'map', label: 'nav.map', keywords: 'palette.keywords.section.map', icon: MapIcon },
  { id: 'tasks', label: 'nav.tasks', keywords: 'palette.keywords.section.tasks', icon: ListTodo },
  { id: 'canvas', label: 'nav.canvas', keywords: 'palette.keywords.section.canvas', icon: Workflow },
  { id: 'workflows', label: 'nav.workflows', keywords: 'palette.keywords.section.workflows', icon: Route },
  { id: 'context', label: 'nav.context', keywords: 'palette.keywords.section.context', icon: BrainCircuit },
  { id: 'worktrees', label: 'nav.worktrees', keywords: 'palette.keywords.section.worktrees', icon: FolderGit2 },
  { id: 'prs', label: 'nav.prs', keywords: 'palette.keywords.section.prs', icon: GitPullRequest },
  { id: 'quotas', label: 'nav.quotas', keywords: 'palette.keywords.section.quotas', icon: Gauge },
  { id: 'achievements', label: 'nav.achievements', keywords: 'palette.keywords.section.achievements', icon: Trophy },
  { id: 'settings', label: 'nav.settings', keywords: 'palette.keywords.section.settings', icon: Settings },
];

/** "Go to <screen>" commands, titled with the screen name in the current language. */
export function sectionItems(setSection: (s: Section) => void): PaletteItem[] {
  return SECTIONS.map((s) => ({
    id: `section:${s.id}`,
    group: 'sections' as const,
    title: t('palette.goTo', { name: t(s.label) }),
    keywords: `${bothLanguages(s.label)} ${bothLanguages(s.keywords)}`,
    icon: s.icon,
    run: () => setSection(s.id),
  }));
}

/** Lower case without accents, so «diagnostico» finds «diagnóstico». */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Items whose visible (translated) text or keywords contain every word of the query. */
export function matchItems(items: PaletteItem[], query: string): PaletteItem[] {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const hay = fold(`${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${bothLanguages(GROUP_LABEL[item.group])}`);
    return words.every((w) => hay.includes(w));
  });
}
