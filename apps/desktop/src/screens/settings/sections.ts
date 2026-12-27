import { Bot, Code2, Cpu, FolderKanban, Plug, Route, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import type { MessageKey } from '../../i18n';

export type SettingsSection = 'general' | 'routing' | 'local' | 'providers' | 'code' | 'workspaces' | 'integrations';
export const SETTINGS_SECTION_KEY = 'nexo.settings.section';

export const SETTINGS_SECTIONS: readonly { id: SettingsSection; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'general', label: 'settings.sections.general', icon: SlidersHorizontal },
  { id: 'routing', label: 'settings.sections.routing', icon: Route },
  { id: 'local', label: 'settings.sections.local', icon: Cpu },
  { id: 'providers', label: 'settings.sections.providers', icon: Bot },
  { id: 'code', label: 'settings.sections.code', icon: Code2 },
  { id: 'workspaces', label: 'settings.sections.workspaces', icon: FolderKanban },
  { id: 'integrations', label: 'settings.sections.integrations', icon: Plug },
];

const IDS = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));
const browser = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

export function readSettingsSection(storage?: Pick<Storage, 'getItem'>): SettingsSection {
  try {
    // Inside the try: reading `localStorage` itself can throw when storage is blocked.
    const v = (storage ?? browser())?.getItem(SETTINGS_SECTION_KEY);
    return v && IDS.has(v) ? (v as SettingsSection) : 'general';
  } catch {
    return 'general';
  }
}

export function writeSettingsSection(s: SettingsSection, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? browser())?.setItem(SETTINGS_SECTION_KEY, s);
  } catch {
    /* private mode: not remembered */
  }
}
