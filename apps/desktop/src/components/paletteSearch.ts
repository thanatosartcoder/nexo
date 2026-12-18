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
import { t, type MessageKey } from '../i18n';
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

// Keywords are search aliases in both languages (not shown), so either language finds the section.
export const SECTIONS: { id: Section; label: MessageKey; keywords: string; icon: LucideIcon }[] = [
  { id: 'map', label: 'nav.map', keywords: 'ciudad edificios modulos city buildings modules', icon: MapIcon },
  { id: 'tasks', label: 'nav.tasks', keywords: 'kanban tablero cola board queue', icon: ListTodo },
  { id: 'canvas', label: 'nav.canvas', keywords: 'pipeline nodos flujo vivo nodes live', icon: Workflow },
  { id: 'workflows', label: 'nav.workflows', keywords: 'yaml plantillas disparadores templates triggers flujos', icon: Route },
  { id: 'context', label: 'nav.context', keywords: 'memoria decisiones traspasos notas documentos prompts reglas memory decisions handoffs notes documents rules', icon: BrainCircuit },
  { id: 'worktrees', label: 'nav.worktrees', keywords: 'git ramas limpiar branches clean', icon: FolderGit2 },
  { id: 'prs', label: 'nav.prs', keywords: 'pull request pr github ci checks review merge', icon: GitPullRequest },
  { id: 'quotas', label: 'nav.quotas', keywords: 'uso informe semanal usage weekly report cuotas ahorro savings', icon: Gauge },
  { id: 'achievements', label: 'nav.achievements', keywords: 'xp nivel cosmeticos level cosmetics logros premios awards', icon: Trophy },
  { id: 'settings', label: 'nav.settings', keywords: 'modelos editor tests notificaciones models notifications ajustes preferences', icon: Settings },
];

/** "Go to <screen>" commands, titled with the screen name in the current language. */
export function sectionItems(setSection: (s: Section) => void): PaletteItem[] {
  return SECTIONS.map((s) => ({
    id: `section:${s.id}`,
    group: 'sections' as const,
    title: t('palette.goTo', { name: t(s.label) }),
    keywords: s.keywords,
    icon: s.icon,
    run: () => setSection(s.id),
  }));
}

/** Items whose visible (translated) text or keywords contain every word of the query. */
export function matchItems(items: PaletteItem[], query: string): PaletteItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const hay = `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${t(GROUP_LABEL[item.group])}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
