import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, Keyboard, Volume2 } from 'lucide-react';
import type { NotificationPrefs } from '@hub/shared';
import { THEME_LIST, themeGradientCss } from '@hub/ui';
import { inTauri } from '../../state/core';
import { themeText } from '../../state/themeLabel';
import { askNotificationPermission, notificationPermission } from '../../state/notifications';
import { playSound } from '../../state/sounds';
import { useT, setLocale, useLocale } from '../../i18n';
import { shortcutText } from '../../i18n/shortcuts';
import { useHub } from '../../state/store';
import { Pill, Toggle, cx } from '../../components/primitives';
import { Lumi } from '../../components/lumi/Lumi';
import { Section } from './shared';

export function GeneralSection() {
  const t = useT();
  const locale = useLocale((s) => s.locale);
  const showToast = useHub((s) => s.showToast);
  const settings = useHub((s) => s.settings);
  const theme = useHub((s) => s.theme);
  const setTheme = useHub((s) => s.setTheme);
  const send = useHub((s) => s.send);
  const [notifPerm, setNotifPerm] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [shortcutDraft, setShortcutDraft] = useState(
    settings?.quickCaptureShortcut === undefined ? 'CommandOrControl+Alt+N' : settings.quickCaptureShortcut,
  );
  const [shortcutErr, setShortcutErr] = useState<string | undefined>();
  useEffect(() => {
    setShortcutDraft(settings?.quickCaptureShortcut === undefined ? 'CommandOrControl+Alt+N' : settings.quickCaptureShortcut);
  }, [settings?.quickCaptureShortcut]);
  useEffect(() => {
    void notificationPermission().then(setNotifPerm);
  }, []);

  const applyShortcut = async (next: string) => {
    const clean = next.trim();
    setShortcutDraft(clean);
    setShortcutErr(undefined);
    if (inTauri()) {
      try {
        await invoke('shortcut_set', { shortcut: clean });
      } catch (err) {
        setShortcutErr(typeof err === 'string' ? err : err instanceof Error ? err.message : t('settings.tray.shortcut.applyFailed'));
        return;
      }
    }
    send({ c: 'settings.update', patch: { quickCaptureShortcut: clean } });
  };

  if (!settings) return null;

  return (
    <>
      <Section
        title="Idioma / Language" // i18n-ignore: bilingual on purpose so it can be found in either language
        hint={t('settings.language.hint')}
      >
        <div className="flex gap-2">
          {(['es', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={locale === l}
              onClick={() => {
                setLocale(l).catch(() => showToast({ kind: 'error', text: { key: 'settings.language.loadFailed' } }));
              }}
              className={cx(
                'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                locale === l ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
              )}
            >
              <span className="text-sm font-medium text-text">
                {l === 'es' ? 'Español' : 'English' /* i18n-ignore: endonyms */}
              </span>
            </button>
          ))}
        </div>
      </Section>

      <Section
        title={t('settings.theme.title')}
        hint={t('settings.theme.hint')}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {THEME_LIST.map((th) => {
            const active = th.id === theme;
            return (
              <button
                key={th.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTheme(th.id)}
                className={cx(
                  'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                  // i18n-ignore: class names
                  active ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
                )}
              >
                <div
                  className="relative h-14 w-full rounded-[10px] border border-white/10 shadow-inner"
                  style={{ background: themeGradientCss(th) }}
                >
                  {active && (
                    <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-cta text-cta-text">
                      <Check size={12} strokeWidth={2.5} />
                    </span>
                  )}
                </div>
                <div>
                  <p className="text-sm font-medium text-text">{themeText(th, 'name', t)}</p>
                  <p className="text-xs text-text-muted">{themeText(th, 'subtitle', t)}</p>
                </div>
              </button>
            );
          })}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <Toggle
            label={t('settings.theme.lowGpu')}
            checked={!!settings.lowGpu}
            onChange={(v) => send({ c: 'settings.update', patch: { lowGpu: v } })}
          />
        </div>
      </Section>

      <Section title={t('settings.mascot.title')} hint={t('settings.mascot.hint')}>
        <div className="flex items-center gap-4">
          <Lumi size="md" mood="idle" label={t('lumi.aria.idle')} />
          <div className="min-w-0 flex-1">
            <Toggle
              label={t('settings.mascot.toggle')}
              checked={settings.mascot !== false}
              onChange={(next) => send({ c: 'settings.update', patch: { mascot: next } })}
            />
          </div>
        </div>
      </Section>

      <Section
        title={t('settings.tray.title')}
        hint={t('settings.tray.hint')}
      >
        <div className="mb-3 flex items-center justify-between gap-3 rounded-[14px] border border-line px-3.5 py-2.5 text-[13px]">
          <span className="text-text-2">
            {t('settings.tray.permission')}{' '}
            <strong className={cx('font-medium', notifPerm === 'granted' ? 'text-gemini' : notifPerm === 'denied' ? 'text-danger' : 'text-warning')}>
              {t(`settings.tray.perm.${notifPerm}`)}
            </strong>
          </span>
          {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
            <Pill className="h-9 text-[12.5px]" onClick={() => void askNotificationPermission().then(setNotifPerm)}>
              {t('settings.tray.askPermission')}
            </Pill>
          )}
        </div>
        {(
          [
            ['workflowFinished', t('settings.tray.notif.workflowFinished')],
            ['approvalPending', t('settings.tray.notif.approvalPending')],
            ['quotaExhausted', t('settings.tray.notif.quotaExhausted')],
            ['quotaRecovered', t('settings.tray.notif.quotaRecovered')],
            ['testsFailed', t('settings.tray.notif.testsFailed')],
            ['prOrCi', t('settings.tray.notif.prOrCi')],
          ] as [keyof NotificationPrefs, string][]
        ).map(([key, label]) => (
          <Toggle
            key={key}
            label={label}
            checked={settings.notifications?.[key] !== false}
            onChange={(v) =>
              send({
                c: 'settings.update',
                patch: { notifications: { ...(settings.notifications ?? {}), [key]: v } },
              })
            }
          />
        ))}
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Toggle
                label={t('settings.tray.sounds')}
                checked={settings.notifications?.sounds !== false}
                onChange={(v) =>
                  send({
                    c: 'settings.update',
                    patch: { notifications: { ...(settings.notifications ?? {}), sounds: v } },
                  })
                }
              />
            </div>
            <Pill className="h-8 text-xs" onClick={() => playSound('workflowFinished', { force: true })}>
              <Volume2 size={13} />
              {t('settings.tray.testSound')}
            </Pill>
          </div>
          <Toggle
            label={t('settings.tray.minimizeToTray')}
            checked={!!settings.minimizeToTray}
            onChange={(v) => send({ c: 'settings.update', patch: { minimizeToTray: v } })}
          />
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-2 text-sm font-medium text-text">
                <Keyboard size={14} className="text-cta" />
                {t('settings.tray.shortcut.title')}
              </p>
              <p className="mt-0.5 text-xs text-text-muted">
                {t('settings.tray.shortcut.hint')}
              </p>
            </div>
            {inTauri() && (
              <Pill className="h-8 text-xs" onClick={() => void invoke('quick_capture_open').catch(() => undefined)}>
                {t('settings.tray.shortcut.open')}
              </Pill>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {(
              [
                ['CommandOrControl+Alt+N', t('settings.tray.shortcut.defaultOption')],
                ['Alt+Shift+N', shortcutText('⌥⇧N')],
                ['CommandOrControl+Shift+Space', shortcutText('⌘⇧Space')],
                ['', t('settings.tray.shortcut.off')],
              ] as const
            ).map(([value, label]) => {
              const active = shortcutDraft === value;
              return (
                <button
                  key={value || 'off'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void applyShortcut(value)}
                  className={cx(
                    'h-8 rounded-full border px-3 font-mono text-[11.5px] transition-colors',
                    // i18n-ignore: class names
                    active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                  )}
                >
                  {label}
                </button>
              );
            })}
            <input
              aria-label={t('settings.tray.shortcut.aria')}
              value={shortcutDraft}
              placeholder={t('settings.tray.shortcut.placeholder')}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onBlur={() => void applyShortcut(shortcutDraft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void applyShortcut(shortcutDraft);
                }
              }}
              className="h-8 min-w-[200px] flex-1 rounded-full border border-line bg-surface px-3 font-mono text-[11.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>
          {shortcutErr && <p className="mt-2 text-xs text-danger">{shortcutErr}</p>}
        </div>
      </Section>
    </>
  );
}
