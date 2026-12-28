import { Bot, Code2, Cpu, FolderKanban, Plug, Route, SlidersHorizontal, Sparkles, type LucideIcon } from 'lucide-react';
import type { MessageKey } from '../../i18n';
import { readKey, writeKey } from '../../state/safeStorage';

export type SettingsSection = 'general' | 'routing' | 'local' | 'providers' | 'code' | 'workspaces' | 'integrations' | 'lumi';
export const SETTINGS_SECTION_KEY = 'nexo.settings.section';

export const SETTINGS_SECTIONS: readonly { id: SettingsSection; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'general', label: 'settings.sections.general', icon: SlidersHorizontal },
  { id: 'routing', label: 'settings.sections.routing', icon: Route },
  { id: 'local', label: 'settings.sections.local', icon: Cpu },
  { id: 'providers', label: 'settings.sections.providers', icon: Bot },
  { id: 'code', label: 'settings.sections.code', icon: Code2 },
  { id: 'workspaces', label: 'settings.sections.workspaces', icon: FolderKanban },
  { id: 'integrations', label: 'settings.sections.integrations', icon: Plug },
  { id: 'lumi', label: 'settings.sections.lumi', icon: Sparkles },
];

const IDS = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));

export function readSettingsSection(storage?: Pick<Storage, 'getItem'>): SettingsSection {
  const v = readKey(SETTINGS_SECTION_KEY, storage);
  return v && IDS.has(v) ? (v as SettingsSection) : 'general';
}

export const writeSettingsSection = (s: SettingsSection, storage?: Pick<Storage, 'setItem'>): void => writeKey(SETTINGS_SECTION_KEY, s, storage);
