import { useState } from 'react';
import { Compass, RefreshCw, Stethoscope } from 'lucide-react';
import type { ModelRef } from '@hub/shared';
import { describeMsg, useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Pill, ProviderIcon, cx } from '../../components/primitives';
import { Section } from './shared';

const EMPTY_STRINGS: string[] = [];

/** Which OpenCode models Hub IA offers (ADR-0014): OpenCode can reach dozens, most of them paid by API. */
function OpenCodeSection() {
  const t = useT();
  const catalog = useHub((s) => s.opencodeCatalog);
  const chosen = useHub((s) => s.settings?.opencodeModels ?? EMPTY_STRINGS);
  const send = useHub((s) => s.send);
  const [filter, setFilter] = useState('');
  const groups = new Map<string, ModelRef[]>();
  for (const m of catalog) {
    if (filter && !`${m.model} ${m.label}`.toLowerCase().includes(filter.toLowerCase())) continue;
    const g = m.label.split(' · ').at(-1) ?? '';
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  const toggle = (id: string) =>
    send({ c: 'settings.update', patch: { opencodeModels: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] } });

  return (
    <Section
      title={t('settings.opencode.title')}
      hint={t('settings.opencode.hint')}
    >
      {catalog.length === 0 ? (
        <p className="text-sm text-text-muted">{t('settings.opencode.empty')}</p>
      ) : (
        <>
          <input
            type="search"
            aria-label={t('settings.opencode.filterAria')}
            placeholder={t('settings.opencode.filterPlaceholder', { n: catalog.length })}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="mb-3 h-10 w-full rounded-full border border-line bg-transparent px-4 text-sm text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
          />
          <div className="max-h-[320px] space-y-4 overflow-y-auto pr-1">
            {[...groups].map(([group, list]) => (
              <fieldset key={group}>
                <legend className="label-mono mb-1.5">{group}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((m) => {
                    const on = chosen.includes(m.model);
                    return (
                      <button
                        key={m.model}
                        type="button"
                        aria-pressed={on}
                        title={m.model}
                        onClick={() => toggle(m.model)}
                        className={cx(
                          'h-9 rounded-full border px-3 text-[12.5px] transition-colors',
                          // i18n-ignore: class names
                          on ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                        )}
                      >
                        {m.label.split(' · ')[0]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-muted">{chosen.length ? t('settings.opencode.chosen', { n: chosen.length }) : t('settings.opencode.noneChosen')}</p>
        </>
      )}
    </Section>
  );
}

export function ProvidersSection() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const cliTools = useHub((s) => s.cliTools);
  const send = useHub((s) => s.send);
  const openDoctor = useHub((s) => s.openDoctor);
  if (!settings) return null;

  return (
    <>
      <Section
        title={t('settings.tools.title')}
        hint={t('settings.tools.hint')}
      >
        <div className="mb-3 flex flex-wrap justify-end gap-2">
          <Pill className="h-9 text-xs" onClick={() => openDoctor('onboarding')}>
            <Compass size={13} />
            {t('settings.tools.onboarding')}
          </Pill>
          <Pill variant="cta" className="h-9 text-xs" onClick={() => openDoctor('doctor')}>
            <Stethoscope size={13} />
            {t('settings.tools.doctor')}
          </Pill>
          <Pill className="h-9 text-xs" onClick={() => send({ c: 'cli.refresh' })}>
            <RefreshCw size={13} />
            {t('settings.tools.refresh')}
          </Pill>
        </div>
        {cliTools.length === 0 ? (
          <p className="text-sm text-text-muted">{t('settings.tools.empty')}</p>
        ) : (
          <ul className="divide-y divide-line">
            {cliTools.map((tool) => {
              const statusColor = !tool.installed ? 'bg-text-muted/40' : tool.authenticated === false ? 'bg-warning' : 'bg-gemini';
              const statusLabel = !tool.installed
                ? t('settings.tools.notInstalled')
                : tool.authenticated === false
                  ? t('settings.tools.noSession')
                  : t('settings.tools.ready');
              return (
                <li key={tool.id} className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm text-text">
                      {tool.id === 'claude-code' ? (
                        <ProviderIcon provider="claude" size={16} />
                      ) : tool.id === 'antigravity' ? (
                        <ProviderIcon provider="gemini" size={16} />
                      ) : tool.id === 'opencode' ? (
                        <ProviderIcon provider="opencode" size={16} />
                      ) : (
                        <span className={cx('h-2 w-2 shrink-0 rounded-full', statusColor)} />
                      )}
                      <span className="font-medium">{tool.label}</span>
                      <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-muted">{tool.bin}</code>
                      {tool.version && <span className="font-mono text-[11px] text-text-muted">v{tool.version}</span>}
                    </p>
                    {tool.note && <p className="mt-0.5 pl-4 text-xs text-text-muted">{describeMsg(tool.noteMsg, tool.note)}</p>}
                  </div>
                  <span
                    className={cx(
                      'shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px]',
                      !tool.installed
                        ? 'border-line text-text-muted'
                        : tool.authenticated === false
                          ? 'border-warning/40 text-warning'
                          : 'border-gemini/40 text-gemini',
                    )}
                  >
                    {statusLabel}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <OpenCodeSection />
    </>
  );
}
