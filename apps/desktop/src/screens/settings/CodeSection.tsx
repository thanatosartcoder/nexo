import { lazy, Suspense, useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Toggle, cx } from '../../components/primitives';
import { BrowserTestCard } from './BrowserTestCard';
import { EDITOR_PRESETS, EditorLogo } from './editorPresets';
import { Section } from './shared';

const CodeGraphCard = lazy(() => import('../../components/CodeGraphCard').then((m) => ({ default: m.CodeGraphCard })));

export function CodeSection() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const send = useHub((s) => s.send);
  const detectedTestCommand = useHub((s) => s.detectedTestCommand);
  const [commands, setCommands] = useState((settings?.allowedCommands ?? []).join('\n'));
  useEffect(() => setCommands((settings?.allowedCommands ?? []).join('\n')), [settings?.allowedCommands]);
  const [editor, setEditor] = useState(settings?.editor ?? '');
  useEffect(() => setEditor(settings?.editor ?? ''), [settings?.editor]);
  const [testCmd, setTestCmd] = useState(settings?.testCommand ?? '');
  useEffect(() => setTestCmd(settings?.testCommand ?? ''), [settings?.testCommand]);

  if (!settings) return null;

  return (
    <>
      <Section
        title={t('settings.git.title')}
        hint={t('settings.git.hint')}
      >
        <p className="label-mono mb-2">{t('settings.git.editor')}</p>
        <div className="flex flex-wrap items-center gap-2">
          {[undefined, ...EDITOR_PRESETS].map((logo) => {
            const preset = logo?.bin ?? '';
            const active = (settings.editor ?? '') === preset;
            return (
              <button
                key={preset || 'auto'}
                type="button"
                aria-pressed={active}
                aria-label={logo?.name}
                title={logo?.name}
                onClick={() => {
                  setEditor(preset);
                  send({ c: 'settings.update', patch: { editor: preset || undefined } });
                }}
                className={cx(
                  'inline-flex h-9 items-center justify-center rounded-full border px-3 text-[12.5px] transition-colors',
                  // i18n-ignore: class names
                  active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                )}
              >
                {logo ? <EditorLogo editor={logo} /> : t('settings.git.auto')}
              </button>
            );
          })}
          <input
            aria-label={t('settings.git.editorAria')}
            value={editor}
            placeholder={t('settings.git.editorPlaceholder')}
            onChange={(e) => setEditor(e.target.value)}
            onBlur={() => send({ c: 'settings.update', patch: { editor: editor.trim() || undefined } })}
            className="h-9 min-w-[180px] flex-1 rounded-full border border-line bg-surface px-3 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
          />
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <p className="label-mono mb-2">{t('settings.git.testCmd')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label={t('settings.git.testCmdAria')}
              value={testCmd}
              placeholder={t('settings.git.testCmdPlaceholder')}
              onChange={(e) => setTestCmd(e.target.value)}
              onBlur={() => send({ c: 'settings.update', patch: { testCommand: testCmd.trim() || undefined } })}
              className="h-10 min-w-[240px] flex-1 rounded-full border border-line bg-surface px-4 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
            {detectedTestCommand && detectedTestCommand !== testCmd && (
              <button
                type="button"
                onClick={() => {
                  setTestCmd(detectedTestCommand);
                  send({ c: 'settings.update', patch: { testCommand: detectedTestCommand } });
                }}
                className="h-10 rounded-full border border-cta/50 bg-glass-hover px-3.5 font-mono text-[12px] text-text transition-colors hover:border-cta"
              >
                {t('settings.git.useDetected', { command: detectedTestCommand })}
              </button>
            )}
          </div>
          <p className="mt-1.5 text-xs text-text-muted">
            {t('settings.git.testCmdHint')}
          </p>
        </div>
      </Section>

      <BrowserTestCard />

      <Section
        title={t('settings.commands.title')}
        hint={t('settings.commands.hint')}
      >
        <textarea
          aria-label={t('settings.commands.aria')}
          rows={10}
          spellCheck={false}
          value={commands}
          onChange={(e) => setCommands(e.target.value)}
          onBlur={() => {
            const list = commands.split('\n').map((l) => l.trim()).filter(Boolean);
            send({ c: 'settings.update', patch: { allowedCommands: list } });
          }}
          className="glass w-full rounded-[14px] p-4 font-mono text-[12.5px] leading-relaxed text-text-2 focus:outline-none"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-xs text-text-muted">{t('settings.commands.saveHint')}</p>
          <Toggle
            label={t('settings.commands.runBudget')}
            checked={(settings.runBudgetTokens ?? 0) > 0}
            onChange={(v) => send({ c: 'settings.update', patch: { runBudgetTokens: v ? 300_000 : 0 } })}
          />
        </div>
        {(settings.runBudgetTokens ?? 0) > 0 && (
          <p className="mt-1 text-right text-xs text-text-muted">{t('settings.commands.runBudgetNote', { k: Math.round((settings.runBudgetTokens ?? 0) / 1000) })}</p>
        )}
      </Section>

      <Section
        title={t('settings.codeGraph.title')}
        hint={t('settings.codeGraph.hint')}
      >
        <Suspense fallback={<p className="text-sm text-text-muted">{t('settings.codeGraph.loading')}</p>}>
          <CodeGraphCard />
        </Suspense>
      </Section>
    </>
  );
}
