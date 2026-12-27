import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Download, FileText, Loader2, Plus, Save, ShieldCheck, Sparkles, Trash2, Upload, Workflow, X } from 'lucide-react';
import { parse } from 'yaml';
import type { FlowEntry } from '@hub/shared';
import { flowToYaml, isParallelStep, issuePathLabel, nextCopyName, parseFlowYaml, replaceFlowModel, slugify, validateImportYaml } from '@hub/workflows';
import { providerColor } from '@hub/ui';
import { FlowSettings } from '../components/FlowSettings';
import { StepFields } from '../components/StepFields';
import { ModelOptions, Select, TextArea, TextInput } from '../components/fields';
import { Count, Glass, Pill, ProviderIcon, cx } from '../components/primitives';
import { checkDraft, draftFromEntry, draftYaml, fmtTokens, issueFor, newDraft, stepLabel, stepPath, useDraftActions } from '../state/flowDraft';
import { useHub } from '../state/store';
import { describeMsg, intlLocale, useT } from '../i18n';

function GenerateBox() {
  const t = useT();
  const send = useHub((s) => s.send);
  const generating = useHub((s) => s.generating);
  const live = useHub((s) => s.mode === 'live');
  const suggestedCommands = useHub((s) => s.suggestedCommands);
  const clearSuggestedCommands = useHub((s) => s.clearSuggestedCommands);
  const allowedCommands = useHub((s) => s.settings?.allowedCommands);
  const [text, setText] = useState('');
  const go = () => {
    if (!text.trim() || generating) return;
    useHub.setState({ generating: true });
    send({ c: 'flow.generate', description: text.trim() });
  };
  const fromRepo = () => {
    if (generating) return;
    useHub.setState({ generating: true });
    send({ c: 'flow.generateFromRepo' });
  };
  const approveSuggested = () => {
    const merged = [...new Set([...(allowedCommands ?? []), ...suggestedCommands])];
    send({ c: 'settings.update', patch: { allowedCommands: merged } });
    clearSuggestedCommands();
  };
  return (
    <Glass className="p-4">
      <label className="label-mono" htmlFor="flow-describe">
        {t('flows.generate.label')}
      </label>
      <TextArea
        id="flow-describe"
        rows={3}
        className="mt-2"
        value={text}
        placeholder={t('flows.generate.placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && go()}
      />
      <div className="mt-3 flex flex-col gap-2">
        <Pill variant="cta" className="w-full" disabled={!live || !text.trim() || generating} onClick={go}>
          {generating ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {generating ? t('flows.generate.generating') : t('flows.generate.generate')}
        </Pill>
        <Pill
          className="w-full text-xs"
          disabled={!live || generating}
          title={t('flows.generate.fromRepoTitle')}
          onClick={fromRepo}
        >
          <FileText size={14} />
          {t('flows.generate.fromRepo')}
        </Pill>
      </div>
      {suggestedCommands.length > 0 && (
        <div className="mt-3 rounded-[12px] border border-gemini/40 bg-gemini/8 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono inline-flex items-center gap-1.5 !text-gemini">
              <ShieldCheck size={12} /> {t('flows.generate.commandsDetected', { n: suggestedCommands.length })}
            </span>
            <button
              type="button"
              aria-label={t('flows.generate.dismissAria')}
              onClick={clearSuggestedCommands}
              className="text-text-muted hover:text-text"
            >
              <X size={12} />
            </button>
          </div>
          <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-text-2">{suggestedCommands.join(' · ')}</p>
          <button
            type="button"
            onClick={approveSuggested}
            className="mt-2 h-8 w-full rounded-full bg-gemini/20 px-3 text-xs font-medium text-gemini transition-colors hover:bg-gemini/30"
          >
            {t('flows.generate.approveAll')}
          </button>
        </div>
      )}
    </Glass>
  );
}

function LibraryItem({ entry, active, onOpen }: { entry: FlowEntry; active: boolean; onOpen: () => void }) {
  const t = useT();
  const firstIssue = entry.issues?.[0];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active || undefined}
        className={cx(
          'w-full rounded-[14px] border px-3.5 py-3 text-left transition-colors',
          // i18n-ignore class names
          active ? 'border-cta/50 bg-glass-hover' : 'border-transparent hover:bg-glass',
        )}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] text-text">{entry.name}</span>
          {entry.error ? (
            <span className="label-mono !text-danger">{t('flows.library.error')}</span>
          ) : (
            <span className={cx('label-mono', entry.source === 'saved' ? '!text-gemini' : '')}>{entry.source === 'saved' ? t('flows.library.saved') : t('flows.library.template')}</span>
          )}
        </span>
        <span className="mt-1 block truncate font-mono text-[11px] text-text-muted">
          {entry.error
            ? firstIssue
              ? `${issuePathLabel(firstIssue, intlLocale())}: ${describeMsg(firstIssue.msg, firstIssue.message)}`
              : entry.error.split('\n')[0]
            : t('flows.library.summary', { steps: entry.steps, tokens: fmtTokens(entry.estimate), trigger: describeMsg(entry.triggerMsg, entry.trigger) })}
        </span>
      </button>
    </li>
  );
}

function YamlTab({ flow }: { flow: Record<string, any> }) {
  const t = useT();
  const setDraft = useHub((s) => s.setDraft);
  const [text, setText] = useState(() => draftYaml(flow));
  const known = useHub((s) => s.models);
  const result = useMemo(() => parseFlowYaml(text, new Set(known.map((m) => m.model))), [text, known]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <textarea
        aria-label={t('flows.yaml.aria')}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          // Keep the form in sync whenever the YAML is at least well-formed.
          try {
            const obj = parse(e.target.value) as Record<string, any> | null;
            const d = useHub.getState().draft;
            if (obj && typeof obj === 'object' && d) setDraft({ ...d, flow: obj, dirty: true });
          } catch {
            // Syntax errors are listed below.
          }
        }}
        className="min-h-0 flex-1 resize-none rounded-[14px] bg-bg-deep p-4 font-mono text-[12.5px] leading-relaxed text-text-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-cta/60"
      />
      <ul className="max-h-28 space-y-0.5 overflow-auto text-[12px]" aria-live="polite">
        {result.ok
          ? result.warnings.map((w) => (
              <li key={w.path + w.message} className="text-warning">
                {issuePathLabel(w, intlLocale())}: {describeMsg(w.msg, w.message)}
              </li>
            ))
          : result.issues.map((i) => (
              <li key={i.path + i.message} className="text-danger">
                {i.line ? t('flows.yaml.line', { line: i.line }) : ''}
                {issuePathLabel(i, intlLocale())}: {describeMsg(i.msg, i.message)}
              </li>
            ))}
        {result.ok && result.warnings.length === 0 && <li className="text-gemini">{t('flows.yaml.valid')}</li>}
      </ul>
    </div>
  );
}

function StepCard({ i, step, total, check, estimate }: { i: number; step: Record<string, any>; total: number; check: ReturnType<typeof checkDraft>; estimate?: number }) {
  const t = useT();
  const { moveStep, removeStep } = useDraftActions();
  const models = useHub((s) => s.models);
  const parallel = isParallelStep(step);
  const provider = parallel ? undefined : models.find((m) => m.model === step.model)?.provider;
  const hasError = check.issues.some((x) => x.path.startsWith(stepPath(i)));
  const title = stepLabel(step);
  return (
    <li className={cx('rounded-[18px] border bg-glass p-4', hasError ? 'border-danger/50' : 'border-line')}>
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-full font-mono text-[13px] text-cta-text" style={{ background: provider ? providerColor[provider] : 'var(--color-text-muted)' }}>
          {i + 1}
        </span>
        <h4 className="flex min-w-0 flex-1 items-center gap-2 truncate text-[15px] text-text">
          <span className="truncate">{title}</span>
          {provider && <ProviderIcon provider={provider} size={14} />}
        </h4>
        {estimate !== undefined && <span className="font-mono text-[11px] text-text-muted">~{fmtTokens(estimate)}</span>}
        <div className="flex">
          <button type="button" aria-label={t('flows.card.up', { n: i + 1 })} disabled={i === 0} onClick={() => moveStep(i, i - 1)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-text disabled:opacity-30">
            <ArrowUp size={16} />
          </button>
          <button type="button" aria-label={t('flows.card.down', { n: i + 1 })} disabled={i === total - 1} onClick={() => moveStep(i, i + 1)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-text disabled:opacity-30">
            <ArrowDown size={16} />
          </button>
          <button type="button" aria-label={t('flows.card.remove', { n: i + 1 })} disabled={total === 1} onClick={() => removeStep(i)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-danger disabled:opacity-30">
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      {parallel ? (
        <div className="space-y-2 text-[12.5px] text-text-2">
          <p className="label-mono">{t('flows.card.parallelGroup', { n: step.parallel.length })}</p>
          <ul className="grid grid-cols-2 gap-2">
            {step.parallel.map((sub: Record<string, any>, bi: number) => (
              <li key={bi} className="rounded-[12px] border border-line px-3 py-2">
                <p className="text-text">{stepLabel(sub)}</p>
                <p className="font-mono text-[11px] text-text-muted">{models.find((m) => m.model === sub.model)?.label ?? sub.model}</p>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] text-text-muted">{t('flows.card.editSubsteps')}</p>
        </div>
      ) : (
        <StepFields index={i} step={step} check={check} />
      )}
    </li>
  );
}

function Editor() {
  const t = useT();
  const draft = useHub((s) => s.draft)!;
  const models = useHub((s) => s.models);
  const defaultModel = useHub((s) => s.defaultModel?.model ?? 'gemini-4-neon');
  const send = useHub((s) => s.send);
  const setDraft = useHub((s) => s.setDraft);
  const setSection = useHub((s) => s.setSection);
  const live = useHub((s) => s.mode === 'live');
  const { setField, addStep } = useDraftActions();
  const [tab, setTab] = useState<'steps' | 'yaml'>('steps');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exported, setExported] = useState<'file' | 'copy' | null>(null);
  const known = useMemo(() => new Set(models.map((m) => m.model)), [models]);
  const check = useMemo(() => checkDraft(draft.flow, known), [draft.flow, known]);
  const flow = draft.flow;
  const steps: Record<string, any>[] = Array.isArray(flow.steps) ? flow.steps : [];

  useEffect(() => setConfirmDelete(false), [draft.previousSlug]);

  const exportYaml = () => {
    const yaml = draftYaml(flow);
    const slug = draft.previousSlug ?? slugify(String(flow.name ?? 'flujo'));
    try {
      const blob = new Blob([yaml], { type: 'text/yaml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}.yaml`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExported('file');
    } catch {
      void navigator.clipboard?.writeText(yaml);
      setExported('copy');
    }
    setTimeout(() => setExported(null), 2000);
  };

  const copyYaml = () => {
    void navigator.clipboard?.writeText(draftYaml(flow));
    setExported('copy');
    setTimeout(() => setExported(null), 2000);
  };

  const save = () => {
    send({ c: 'flow.save', yaml: draftYaml(flow), previousSlug: draft.previousSlug });
    setDraft({ ...draft, dirty: false, origin: 'saved', previousSlug: slugify(String(flow.name ?? '')) });
  };

  return (
    <Glass className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-start gap-4 border-b border-line p-5">
        <div className="min-w-0 flex-1">
          <p className="label-mono">
            {draft.origin === 'saved' ? `.hub/flujos/${draft.previousSlug}.yaml` : draft.origin === 'template' ? t('flows.editor.originTemplate') : draft.origin === 'generated' ? t('flows.editor.originGenerated') : t('flows.editor.originNew')}
            {draft.dirty && <span className="ml-2 !text-warning">{t('flows.editor.unsaved')}</span>}
          </p>
          <input
            aria-label={t('flows.editor.nameAria')}
            value={flow.name ?? ''}
            onChange={(e) => setField('name', e.target.value)}
            className="mt-1 w-full bg-transparent text-[26px] font-light tracking-tight text-text focus:outline-none"
          />
          <input
            aria-label={t('flows.editor.descriptionAria')}
            value={flow.description ?? ''}
            placeholder={t('flows.editor.descriptionPlaceholder')}
            onChange={(e) => setField('description', e.target.value || undefined)}
            className="mt-0.5 w-full bg-transparent text-sm text-text-2 placeholder:text-text-muted focus:outline-none"
          />
          {issueFor(check, 'nombre') && <p className="text-[12px] text-danger">{issueFor(check, 'nombre')}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {draft.origin === 'saved' && draft.previousSlug && (
            <Pill
              variant={confirmDelete ? 'warning' : 'glass'}
              aria-label={t('flows.editor.deleteAria')}
              onClick={() => {
                if (!confirmDelete) return setConfirmDelete(true);
                send({ c: 'flow.delete', slug: draft.previousSlug! });
                setDraft(undefined);
              }}
            >
              <Trash2 size={15} /> {confirmDelete ? t('flows.editor.deleteConfirm') : ''}
            </Pill>
          )}
          <Pill onClick={exportYaml} title={t('flows.editor.exportTitle')}>
            {exported === 'file' ? <Check size={15} /> : <Download size={15} />}
            {exported === 'file' ? t('flows.editor.exported') : t('flows.editor.export')}
          </Pill>
          <Pill onClick={copyYaml} aria-label={t('flows.editor.copyYamlAria')} title={t('flows.editor.copyYamlAria')}>
            {exported === 'copy' ? <Check size={15} /> : <Copy size={15} />}
          </Pill>
          <Pill onClick={() => setSection('canvas')}>
            <Workflow size={15} /> {t('flows.editor.viewInCanvas')}
          </Pill>
          <Pill variant="cta" disabled={!live || !check.ok || !draft.dirty} onClick={save} title={!check.ok ? t('flows.editor.fixToSave') : undefined}>
            <Save size={15} /> {t('common.save')}
          </Pill>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col p-5">
          <div role="tablist" aria-label={t('flows.editor.tabsAria')} className="mb-4 flex gap-1.5">
            {(
              [
                ['steps', t('flows.editor.tabSteps')],
                ['yaml', 'YAML'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cx('flex h-9 items-center gap-2 rounded-full px-4 text-[13px]', tab === id ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
              >
                {label}
                {id === 'steps' && <Count>{steps.length}</Count>}
              </button>
            ))}
          </div>
          {tab === 'steps' ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <ol className="space-y-3">
                {steps.map((s, i) => (
                  <StepCard key={i} i={i} step={s} total={steps.length} check={check} estimate={check.estimate?.steps[i]} />
                ))}
              </ol>
              {issueFor(check, 'pasos') && <p className="mt-2 text-[12px] text-danger">{issueFor(check, 'pasos')}</p>}
              <Pill className="mt-3 w-full border border-dashed border-line-strong !bg-transparent" disabled={steps.length >= 12} onClick={() => addStep('implementer', defaultModel)}>
                <Plus size={15} /> {t('flows.editor.addStep')}
              </Pill>
            </div>
          ) : (
            <YamlTab key={draft.previousSlug ?? draft.origin} flow={flow} />
          )}
        </div>
        <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-line p-5">
          <FlowSettings flow={flow} check={check} />
          {!check.ok && (
            <div className="mt-5 rounded-[14px] border border-danger/40 p-3">
              <p className="label-mono !text-danger">{t('flows.editor.toFix')}</p>
              <ul className="mt-1.5 space-y-1 text-[12px] text-text-2">
                {check.issues.map((i) => (
                  <li key={i.path + i.message}>
                    <span className="font-mono text-text-muted">{issuePathLabel(i, intlLocale())}</span> · {describeMsg(i.msg, i.message)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </Glass>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  const models = useHub((s) => s.models);
  const flows = useHub((s) => s.flows);
  const live = useHub((s) => s.mode === 'live');
  const send = useHub((s) => s.send);
  const setDraft = useHub((s) => s.setDraft);
  const [text, setText] = useState('');
  const [collision, setCollision] = useState<'copy' | 'replace'>('copy');
  const fileRef = useRef<HTMLInputElement>(null);

  const known = useMemo(() => new Set(models.map((m) => m.model)), [models]);
  const savedSlugs = useMemo(() => new Set(flows.filter((f) => f.source === 'saved').map((f) => f.slug)), [flows]);
  const check = useMemo(() => (text.trim() ? validateImportYaml(text, known) : null), [text, known]);
  const exists = check?.ok ? savedSlugs.has(check.slug) : false;
  const copyTarget = check?.ok && exists ? nextCopyName(check.flow.name, savedSlugs) : undefined;

  const onFile = async (file?: File) => {
    if (!file) return;
    setText(await file.text());
  };

  const replaceUnknown = (from: string, to: string) => {
    if (!check || check.ok || !check.flow || !to) return;
    setText(flowToYaml(replaceFlowModel(check.flow, from, to)));
  };

  const confirm = () => {
    if (!check?.ok || !live) return;
    const isCopy = exists && collision === 'copy' && copyTarget;
    const finalFlow = isCopy ? { ...check.flow, name: copyTarget.name } : check.flow;
    const finalYaml = isCopy ? flowToYaml(finalFlow) : text;
    const finalSlug = isCopy ? copyTarget.slug : check.slug;
    send({ c: 'flow.save', yaml: finalYaml, ...(exists && collision === 'replace' ? { previousSlug: check.slug } : {}) });
    setDraft({ origin: 'saved', previousSlug: finalSlug, flow: finalFlow, dirty: false });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('flows.import.dialogAria')}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-40 grid place-items-center bg-bg-deep/75 p-6 backdrop-blur-sm"
    >
      <Glass className="flex max-h-[85vh] w-full max-w-[640px] flex-col gap-4 p-5 !bg-panel-solid/95">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="label-mono">{t('flows.import.kicker')}</p>
            <h3 className="mt-0.5 text-[18px] font-light text-text">{t('flows.import.heading')}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-text">
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".yaml,.yml,text/yaml,text/plain"
            className="hidden"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          <Pill onClick={() => fileRef.current?.click()}>
            <Upload size={15} /> {t('flows.import.chooseFile')}
          </Pill>
          <span className="text-[12px] text-text-muted">{t('flows.import.orPaste')}</span>
        </div>

        <TextArea
          aria-label={t('flows.import.contentAria')}
          spellCheck={false}
          rows={10}
          value={text}
          placeholder={t('flows.import.placeholder')}
          onChange={(e) => setText(e.target.value)}
          className="font-mono text-[12.5px]"
        />

        {check && !check.ok && (
          <div className="flex flex-col gap-2.5 rounded-[14px] border border-danger/40 p-3.5 text-[12.5px]">
            <p className="label-mono !text-danger">{t('flows.import.errorsTitle')}</p>
            <ul className="max-h-28 space-y-1 overflow-auto text-text-2">
              {check.issues.map((i) => (
                <li key={i.path + i.message}>
                  {i.line ? t('flows.yaml.line', { line: i.line }) : ''}
                  <span className="font-mono text-text-muted">{issuePathLabel(i, intlLocale())}</span>: {describeMsg(i.msg, i.message)}
                </li>
              ))}
            </ul>
            {check.unknownModels.length > 0 && check.flow && (
              <div className="space-y-2 border-t border-line pt-2.5">
                <p className="text-[12px] text-text">{t('flows.import.replaceModels')}</p>
                {check.unknownModels.map((bad) => (
                  <div key={bad} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{bad}</span>
                    <span className="text-text-muted">→</span>
                    <Select
                      aria-label={t('flows.import.replaceAria', { model: bad })}
                      className="h-9 max-w-[240px]"
                      value=""
                      onChange={(e) => replaceUnknown(bad, e.target.value)}
                    >
                      <ModelOptions models={models} empty={t('flows.import.chooseModel')} />
                    </Select>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {check?.ok && exists && copyTarget && (
          <div className="flex flex-col gap-2 rounded-[14px] border border-warning/45 p-3.5 text-[12.5px]">
            <p className="text-warning">
              {t('flows.import.exists', { slug: check.slug })}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={collision === 'copy'}
                onClick={() => setCollision('copy')}
                className={cx(
                  'h-9 rounded-full border px-3 text-[12.5px] transition-colors',
                  collision === 'copy' ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                )}
              >
                {t('flows.import.asCopy', { slug: copyTarget.slug })}
              </button>
              <button
                type="button"
                aria-pressed={collision === 'replace'}
                onClick={() => setCollision('replace')}
                className={cx(
                  'h-9 rounded-full border px-3 text-[12.5px] transition-colors',
                  collision === 'replace' ? 'border-warning/60 bg-glass-hover text-warning' : 'border-line text-text-muted hover:text-text',
                )}
              >
                {t('flows.import.replace', { slug: check.slug })}
              </button>
            </div>
          </div>
        )}

        {check?.ok && !exists && (
          <p className="text-[12.5px] text-gemini">
            {t('flows.import.valid', { slug: check.slug, steps: check.flow.steps.length })}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Pill onClick={onClose}>{t('common.cancel')}</Pill>
          <Pill variant="cta" disabled={!live || !check?.ok} onClick={confirm}>
            <Upload size={15} /> {t('flows.import.confirm')}
          </Pill>
        </div>
      </Glass>
    </div>
  );
}

/** Flujos de trabajo (SPEC §12.1 #5): library, describe → YAML, step editor, triggers and options. */
export function WorkflowsScreen() {
  const t = useT();
  const flows = useHub((s) => s.flows);
  const draft = useHub((s) => s.draft);
  const setDraft = useHub((s) => s.setDraft);
  const defaultModel = useHub((s) => s.defaultModel?.model);
  const [pending, setPending] = useState<FlowEntry | 'new'>();
  const [importing, setImporting] = useState(false);

  // Start on the first flow of the library.
  useEffect(() => {
    if (!draft && flows[0]) setDraft(draftFromEntry(flows[0]));
  }, [draft, flows, setDraft]);

  const open = (target: FlowEntry | 'new') => {
    if (draft?.dirty) return setPending(target);
    setPending(undefined);
    setDraft(target === 'new' ? newDraft(defaultModel) : draftFromEntry(target));
  };
  const activeSlug = draft?.previousSlug ?? (draft?.origin === 'template' ? (draft.templateSlug ?? slugify(String(draft.flow.name ?? ''))) : undefined);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4">
      <div className="flex w-[320px] shrink-0 flex-col gap-4">
        <GenerateBox />
        <Glass className="flex min-h-0 flex-1 flex-col p-3">
          <div className="flex items-center justify-between gap-1.5 px-2 pb-2 pt-1">
            <h2 className="text-[15px] text-text">{t('flows.library.title')}</h2>
            <div className="flex items-center gap-1.5">
              <Pill className="h-9 px-3 text-[13px]" onClick={() => setImporting(true)}>
                <Upload size={14} /> {t('common.import')}
              </Pill>
              <Pill className="h-9 px-3 text-[13px]" onClick={() => open('new')}>
                <Plus size={14} /> {t('flows.library.new')}
              </Pill>
            </div>
          </div>
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {flows.map((f) => (
              <LibraryItem key={f.slug} entry={f} active={f.slug === activeSlug} onOpen={() => open(f)} />
            ))}
          </ul>
        </Glass>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {pending && (
          <div role="alert" className="glass flex items-center gap-3 rounded-[var(--radius-card)] px-4 py-2 text-sm">
            <span className="flex-1 text-warning">{t('flows.pending.message', { name: String(draft?.flow.name ?? '') })}</span>
            <Pill className="h-9" onClick={() => setPending(undefined)}>
              {t('flows.pending.keepEditing')}
            </Pill>
            <Pill
              variant="warning"
              className="h-9"
              onClick={() => {
                const target = pending;
                setPending(undefined);
                setDraft(target === 'new' ? newDraft(defaultModel) : draftFromEntry(target));
              }}
            >
              {t('flows.pending.discard')}
            </Pill>
          </div>
        )}
        {draft ? (
          <Editor />
        ) : (
          <Glass className="grid flex-1 place-items-center text-sm text-text-muted">
            <TextInput readOnly value={t('flows.library.pick')} className="max-w-xs text-center" />
          </Glass>
        )}
      </div>
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
