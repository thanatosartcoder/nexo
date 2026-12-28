import { useEffect, useState } from 'react';
import type { HubCommand, HubSettings, LumiChatter } from '@hub/shared';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Pill, Toggle } from '../../components/primitives';
import { TextInput } from '../../components/fields';
import { Section } from './shared';
import { AUTOMATION_KINDS, CHATTER_LEVELS, DAILY_CAP_MAX, DAILY_CAP_MIN, automationOf, commitDailyCap, withAutomation } from './lumiSettings';

/** Dimmed and inert while its switch is off; the controls inside are disabled too. */
const dim = (off: boolean) => (off ? { opacity: 0.4 } : undefined);

export function LumiSectionView({ settings, send }: { settings: HubSettings; send: (cmd: HubCommand) => void }) {
  const t = useT();
  const auto = automationOf(settings);
  const mascotOn = settings.mascot !== false;
  const chatter: LumiChatter = settings.lumiChatter ?? 'normal';
  const off = !auto.enabled;
  const [capDraft, setCapDraft] = useState(String(auto.dailyCap));
  useEffect(() => setCapDraft(String(auto.dailyCap)), [auto.dailyCap]);

  const patchAuto = (p: Parameters<typeof withAutomation>[1]) =>
    send({ c: 'settings.update', patch: { automation: withAutomation(settings, p) } });
  const commitCap = (value: string) => {
    const r = commitDailyCap(value, auto.dailyCap);
    setCapDraft(r.draft);
    if (r.send !== undefined) patchAuto({ dailyCap: r.send });
  };

  return (
    <>
      <Section title={t('settings.lumi.title')} hint={t('settings.lumi.hint')}>
        <div className="flex flex-wrap gap-2" style={dim(!mascotOn)}>
          {CHATTER_LEVELS.map((level) => (
            <Pill
              key={level}
              className="h-8 text-xs"
              variant={chatter === level ? 'cta' : 'glass'}
              aria-pressed={chatter === level}
              disabled={!mascotOn}
              onClick={() => send({ c: 'settings.update', patch: { lumiChatter: level } })}
            >
              {t(`settings.lumi.chatter.${level}`)}
            </Pill>
          ))}
        </div>
        <p className="mt-2 text-xs text-text-muted">{mascotOn ? t(`settings.lumi.chatter.${chatter}Hint`) : t('settings.lumi.off')}</p>
      </Section>

      <Section title={t('settings.lumi.auto.title')} hint={t('settings.lumi.auto.hint')}>
        <Toggle label={t('settings.lumi.auto.toggle')} checked={auto.enabled} onChange={(v) => patchAuto({ enabled: v })} />
        <div className="mt-3 border-t border-line pt-3" style={dim(off)}>
          <p className="text-sm font-medium text-text">{t('settings.lumi.auto.kinds')}</p>
          {AUTOMATION_KINDS.map((k) => (
            <Toggle
              key={k}
              label={t(`settings.lumi.auto.${k}`)}
              checked={auto.kinds[k]}
              disabled={off}
              onChange={(v) => patchAuto({ kinds: { [k]: v } })}
            />
          ))}
        </div>
        <div className="mt-3 border-t border-line pt-3" style={dim(off)}>
          <p className="text-sm font-medium text-text">{t('settings.lumi.auto.cap')}</p>
          <p className="mt-0.5 text-xs text-text-muted">{t('settings.lumi.auto.capHint')}</p>
          <div className="mt-2" style={{ maxWidth: 120 }}>
            <TextInput
              type="number"
              inputMode="numeric"
              min={DAILY_CAP_MIN}
              max={DAILY_CAP_MAX}
              step={1}
              aria-label={t('settings.lumi.auto.cap')}
              disabled={off}
              value={capDraft}
              onChange={(e) => setCapDraft(e.target.value)}
              onBlur={(e) => commitCap(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitCap(e.currentTarget.value);
                }
              }}
            />
          </div>
        </div>
        <div className="mt-3 border-t border-line pt-3" style={dim(off)}>
          <p className="text-sm font-medium text-text">{t('settings.lumi.auto.scope')}</p>
          <p className="mt-0.5 text-xs text-text-muted">{t('settings.lumi.auto.scopeHint')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(['mine', 'all'] as const).map((scope) => (
              <Pill
                key={scope}
                className="h-8 text-xs"
                variant={auto.scope === scope ? 'cta' : 'glass'}
                aria-pressed={auto.scope === scope}
                disabled={off}
                onClick={() => patchAuto({ scope })}
              >
                {t(`settings.lumi.auto.${scope}`)}
              </Pill>
            ))}
          </div>
        </div>
      </Section>
    </>
  );
}

export function LumiSection() {
  const settings = useHub((s) => s.settings);
  const send = useHub((s) => s.send);
  if (!settings) return null;
  return <LumiSectionView settings={settings} send={send} />;
}
