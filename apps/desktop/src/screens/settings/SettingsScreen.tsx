import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import { version } from '../../../package.json';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { Glass, cx } from '../../components/primitives';
import { SETTINGS_SECTIONS, type SettingsSection } from './sections';
import { GeneralSection } from './GeneralSection';
import { RoutingSection } from './RoutingSection';
import { LocalAiSection } from './LocalAiSection';
import { ProvidersSection } from './ProvidersSection';
import { CodeSection } from './CodeSection';
import { WorkspacesSection } from './WorkspacesSection';
import { IntegrationsSection } from './IntegrationsSection';
import { LumiSection } from './LumiSection';

const BODY: Record<SettingsSection, ComponentType> = {
  general: GeneralSection,
  routing: RoutingSection,
  local: LocalAiSection,
  providers: ProvidersSection,
  code: CodeSection,
  workspaces: WorkspacesSection,
  integrations: IntegrationsSection,
  lumi: LumiSection,
};

/** Below this width the section menu becomes a horizontal strip above the panel. */
const NARROW_PX = 900;

export function SettingsScreen() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const active = useHub((s) => s.settingsSection);
  const open = useHub((s) => s.openSettings);
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? NARROW_PX) < NARROW_PX));
    ro.observe(el);
    return () => ro.disconnect();
  }, [settings]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [active]);

  if (!settings) {
    return (
      <div className="grid flex-1 place-items-center">
        <Glass className="max-w-md p-8 text-center">
          <p className="label-mono">{t('settings.title')}</p>
          <p className="mt-3 text-sm text-text-2">{t('settings.unavailable')}</p>
        </Glass>
      </div>
    );
  }

  const onKey = (e: KeyboardEvent) => {
    const i = SETTINGS_SECTIONS.findIndex((s) => s.id === active);
    const next = narrow ? 'ArrowRight' : 'ArrowDown';
    const prev = narrow ? 'ArrowLeft' : 'ArrowUp';
    const to = e.key === next ? i + 1 : e.key === prev ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? SETTINGS_SECTIONS.length - 1 : -1;
    if (to < 0 || to >= SETTINGS_SECTIONS.length) return;
    e.preventDefault();
    const id = SETTINGS_SECTIONS[to]!.id;
    open(id);
    document.getElementById(`settings-tab-${id}`)?.focus();
  };

  const Body = BODY[active];
  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4">
        <div className="flex items-baseline justify-between gap-4 px-1">
          <h1 className="text-3xl font-light tracking-tight text-text">{t('settings.title')}</h1>
          <span className="select-text whitespace-nowrap text-xs text-text-2">{t('settings.version', { version })}</span>
        </div>
        <div className="flex min-h-0 flex-1 gap-6" style={{ flexDirection: narrow ? 'column' : 'row' }}>
          <div
            role="tablist"
            aria-orientation={narrow ? 'horizontal' : 'vertical'}
            aria-label={t('settings.sections.navAria')}
            onKeyDown={onKey}
            className={cx('flex shrink-0 gap-1', narrow ? 'overflow-x-auto' : 'w-48 flex-col')}
          >
            {SETTINGS_SECTIONS.map((s) => {
              const selected = s.id === active;
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
                  id={`settings-tab-${s.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="settings-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => open(s.id)}
                  className={cx(
                    'flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3 text-left text-sm',
                    // i18n-ignore: class names
                    selected ? 'border-cta/60 bg-cta/10 text-text' : 'border-transparent text-text-2 hover:bg-glass-hover',
                  )}
                >
                  <Icon size={16} />
                  {t(s.label)}
                </button>
              );
            })}
          </div>
          <div ref={scroller} id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${active}`} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <div className="space-y-4 pb-8">
              <Body />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
