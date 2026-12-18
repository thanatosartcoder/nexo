import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Download, FileText, Loader2, Plus, Save, ShieldCheck, Sparkles, Trash2, Upload, Workflow, X } from 'lucide-react';
import { parse } from 'yaml';
import type { FlowEntry } from '@hub/shared';
import { ROLE_LABEL, flowToYaml, isParallelStep, nextCopyName, parseFlowYaml, replaceFlowModel, slugify, validateImportYaml, type FlowRole } from '@hub/workflows';
import { providerColor } from '@hub/ui';
import { FlowSettings } from '../components/FlowSettings';
import { StepFields } from '../components/StepFields';
import { ModelOptions, Select, TextArea, TextInput } from '../components/fields';
import { Count, Glass, Pill, ProviderIcon, cx } from '../components/primitives';
import { checkDraft, draftFromEntry, draftYaml, fmtTokens, issueFor, newDraft, stepPath, useDraftActions } from '../state/flowDraft';
import { useHub } from '../state/store';

function GenerateBox() {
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
        Describirlo en palabras
      </label>
      <TextArea
        id="flow-describe"
        rows={3}
        className="mt-2"
        value={text}
        placeholder="Ej.: investiga el bug, arréglalo con Neon, que Claude lo revise y documenta el cambio"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && go()}
      />
      <div className="mt-3 flex flex-col gap-2">
        <Pill variant="cta" className="w-full" disabled={!live || !text.trim() || generating} onClick={go}>
          {generating ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {generating ? 'Generando con un modelo barato…' : 'Generar flujo'}
        </Pill>
        <Pill
          className="w-full text-xs"
          disabled={!live || generating}
          title="Lee CLAUDE.md, AGENTS.md y scripts del proyecto para proponer un flujo y sus comandos seguros"
          onClick={fromRepo}
        >
          <FileText size={14} />
          Generar desde CLAUDE.md
        </Pill>
      </div>
      {suggestedCommands.length > 0 && (
        <div className="mt-3 rounded-[12px] border border-gemini/40 bg-gemini/8 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono inline-flex items-center gap-1.5 !text-gemini">
              <ShieldCheck size={12} /> {suggestedCommands.length} comandos detectados
            </span>
            <button
              type="button"
              aria-label="Descartar sugerencias"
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
            Aprobar todos en Ajustes · Comandos
          </button>
        </div>
      )}
    </Glass>
  );
}

function LibraryItem({ entry, active, onOpen }: { entry: FlowEntry; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active || undefined}
        className={cx(
          'w-full rounded-[14px] border px-3.5 py-3 text-left transition-colors',
          active ? 'border-cta/50 bg-glass-hover' : 'border-transparent hover:bg-glass',
        )}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] text-text">{entry.name}</span>
          {entry.error ? (
            <span className="label-mono !text-danger">Error</span>
          ) : (
            <span className={cx('label-mono', entry.source === 'saved' ? '!text-gemini' : '')}>{entry.source === 'saved' ? 'Guardado' : 'Plantilla'}</span>
          )}
        </span>
        <span className="mt-1 block truncate font-mono text-[11px] text-text-muted">
          {entry.error ? entry.error.split('\n')[0] : `${entry.steps} pasos · ~${fmtTokens(entry.estimate)} · ${entry.trigger}`}
        </span>
      </button>
    </li>
  );
}

function YamlTab({ flow }: { flow: Record<string, any> }) {
  const setDraft = useHub((s) => s.setDraft);
  const [text, setText] = useState(() => draftYaml(flow));
  const known = useHub((s) => s.models);
  const result = useMemo(() => parseFlowYaml(text, new Set(known.map((m) => m.model))), [text, known]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <textarea
        aria-label="YAML del flujo"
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
                {w.path}: {w.message}
              </li>
            ))
          : result.issues.map((i) => (
              <li key={i.path + i.message} className="text-danger">
                {i.line ? `Línea ${i.line} · ` : ''}
                {i.path}: {i.message}
              </li>
            ))}
        {result.ok && result.warnings.length === 0 && <li className="text-gemini">YAML válido.</li>}
      </ul>
    </div>
  );
}

function StepCard({ i, step, total, check, estimate }: { i: number; step: Record<string, any>; total: number; check: ReturnType<typeof checkDraft>; estimate?: number }) {
  const { moveStep, removeStep } = useDraftActions();
  const models = useHub((s) => s.models);
  const parallel = isParallelStep(step);
  const provider = parallel ? undefined : models.find((m) => m.model === step.model)?.provider;
  const hasError = check.issues.some((x) => x.path.startsWith(stepPath(i)));
  const title = parallel
    ? step.name || step.parallel.map((s: Record<string, any>) => s.name || ROLE_LABEL[s.role as FlowRole] || s.role).join(' + ')
    : step.name || ROLE_LABEL[step.role as FlowRole] || step.role;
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
          <button type="button" aria-label={`Subir paso ${i + 1}`} disabled={i === 0} onClick={() => moveStep(i, i - 1)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-text disabled:opacity-30">
            <ArrowUp size={16} />
          </button>
          <button type="button" aria-label={`Bajar paso ${i + 1}`} disabled={i === total - 1} onClick={() => moveStep(i, i + 1)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-text disabled:opacity-30">
            <ArrowDown size={16} />
          </button>
          <button type="button" aria-label={`Quitar paso ${i + 1}`} disabled={total === 1} onClick={() => removeStep(i)} className="grid h-11 w-9 place-items-center rounded-full text-text-muted hover:text-danger disabled:opacity-30">
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      {parallel ? (
        <div className="space-y-2 text-[12.5px] text-text-2">
          <p className="label-mono">Grupo en paralelo ({step.parallel.length} pasos simultáneos)</p>
          <ul className="grid grid-cols-2 gap-2">
            {step.parallel.map((sub: Record<string, any>, bi: number) => (
              <li key={bi} className="rounded-[12px] border border-line px-3 py-2">
                <p className="text-text">{sub.name || ROLE_LABEL[sub.role as FlowRole] || sub.role}</p>
                <p className="font-mono text-[11px] text-text-muted">{models.find((m) => m.model === sub.model)?.label ?? sub.model}</p>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] text-text-muted">Edita los subpasos en la pestaña YAML.</p>
        </div>
      ) : (
        <StepFields index={i} step={step} check={check} />
      )}
    </li>
  );
}

function Editor() {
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
            {draft.origin === 'saved' ? `.hub/flujos/${draft.previousSlug}.yaml` : draft.origin === 'template' ? 'Plantilla · guárdala para editarla' : draft.origin === 'generated' ? 'Generado · revísalo antes de guardar' : 'Nuevo flujo'}
            {draft.dirty && <span className="ml-2 !text-warning">· sin guardar</span>}
          </p>
          <input
            aria-label="Nombre del flujo"
            value={flow.name ?? ''}
            onChange={(e) => setField('name', e.target.value)}
            className="mt-1 w-full bg-transparent text-[26px] font-light tracking-tight text-text focus:outline-none"
          />
          <input
            aria-label="Descripción"
            value={flow.description ?? ''}
            placeholder="Descripción breve (opcional)"
            onChange={(e) => setField('description', e.target.value || undefined)}
            className="mt-0.5 w-full bg-transparent text-sm text-text-2 placeholder:text-text-muted focus:outline-none"
          />
          {issueFor(check, 'nombre') && <p className="text-[12px] text-danger">{issueFor(check, 'nombre')}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {draft.origin === 'saved' && draft.previousSlug && (
            <Pill
              variant={confirmDelete ? 'warning' : 'glass'}
              aria-label="Eliminar flujo"
              onClick={() => {
                if (!confirmDelete) return setConfirmDelete(true);
                send({ c: 'flow.delete', slug: draft.previousSlug! });
                setDraft(undefined);
              }}
            >
              <Trash2 size={15} /> {confirmDelete ? '¿Eliminar el archivo?' : ''}
            </Pill>
          )}
          <Pill onClick={exportYaml} title="Descargar archivo .yaml">
            {exported === 'file' ? <Check size={15} /> : <Download size={15} />}
            {exported === 'file' ? 'Exportado' : 'Exportar'}
          </Pill>
          <Pill onClick={copyYaml} aria-label="Copiar YAML al portapapeles" title="Copiar YAML al portapapeles">
            {exported === 'copy' ? <Check size={15} /> : <Copy size={15} />}
          </Pill>
          <Pill onClick={() => setSection('canvas')}>
            <Workflow size={15} /> Ver en canvas
          </Pill>
          <Pill variant="cta" disabled={!live || !check.ok || !draft.dirty} onClick={save} title={!check.ok ? 'Corrige los errores para guardar' : undefined}>
            <Save size={15} /> Guardar
          </Pill>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col p-5">
          <div role="tablist" aria-label="Vista del editor" className="mb-4 flex gap-1.5">
            {(
              [
                ['steps', `Pasos`],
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
                <Plus size={15} /> Añadir paso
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
              <p className="label-mono !text-danger">Por corregir</p>
              <ul className="mt-1.5 space-y-1 text-[12px] text-text-2">
                {check.issues.map((i) => (
                  <li key={i.path + i.message}>
                    <span className="font-mono text-text-muted">{i.path}</span> · {i.message}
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
      aria-label="Importar flujo YAML"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-40 grid place-items-center bg-bg-deep/75 p-6 backdrop-blur-sm"
    >
      <Glass className="flex max-h-[85vh] w-full max-w-[640px] flex-col gap-4 p-5 !bg-panel-solid/95">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="label-mono">Importar flujo</p>
            <h3 className="mt-0.5 text-[18px] font-light text-text">Carga un archivo .yaml o pega su contenido</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-text">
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
            <Upload size={15} /> Elegir archivo .yaml
          </Pill>
          <span className="text-[12px] text-text-muted">o pega el YAML debajo</span>
        </div>

        <TextArea
          aria-label="Contenido YAML a importar"
          spellCheck={false}
          rows={10}
          value={text}
          placeholder={'name: Mi flujo\nsteps:\n  - role: implementer\n    model: gemini-4-neon'}
          onChange={(e) => setText(e.target.value)}
          className="font-mono text-[12.5px]"
        />

        {check && !check.ok && (
          <div className="flex flex-col gap-2.5 rounded-[14px] border border-danger/40 p-3.5 text-[12.5px]">
            <p className="label-mono !text-danger">Errores en el YAML</p>
            <ul className="max-h-28 space-y-1 overflow-auto text-text-2">
              {check.issues.map((i) => (
                <li key={i.path + i.message}>
                  {i.line ? `Línea ${i.line} · ` : ''}
                  <span className="font-mono text-text-muted">{i.path}</span>: {i.message}
                </li>
              ))}
            </ul>
            {check.unknownModels.length > 0 && check.flow && (
              <div className="space-y-2 border-t border-line pt-2.5">
                <p className="text-[12px] text-text">Sustituir modelos no disponibles antes de guardar:</p>
                {check.unknownModels.map((bad) => (
                  <div key={bad} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-warning">{bad}</span>
                    <span className="text-text-muted">→</span>
                    <Select
                      aria-label={`Sustituir ${bad}`}
                      className="h-9 max-w-[240px]"
                      value=""
                      onChange={(e) => replaceUnknown(bad, e.target.value)}
                    >
                      <ModelOptions models={models} empty="Elegir modelo…" />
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
              Ya existe un flujo guardado con el slug <span className="font-mono">{check.slug}</span>.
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
                Guardar como copia ({copyTarget.slug})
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
                Reemplazar existente ({check.slug})
              </button>
            </div>
          </div>
        )}

        {check?.ok && !exists && (
          <p className="text-[12.5px] text-gemini">
            Flujo válido: se guardará como <span className="font-mono">{check.slug}.yaml</span> ({check.flow.steps.length} pasos).
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Pill onClick={onClose}>Cancelar</Pill>
          <Pill variant="cta" disabled={!live || !check?.ok} onClick={confirm}>
            <Upload size={15} /> Importar y guardar
          </Pill>
        </div>
      </Glass>
    </div>
  );
}

/** Flujos de trabajo (SPEC §12.1 #5): library, describe → YAML, step editor, triggers and options. */
export function WorkflowsScreen() {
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
    <div className="flex min-h-0 flex-1 gap-4">
      <div className="flex w-[320px] shrink-0 flex-col gap-4">
        <GenerateBox />
        <Glass className="flex min-h-0 flex-1 flex-col p-3">
          <div className="flex items-center justify-between gap-1.5 px-2 pb-2 pt-1">
            <h2 className="text-[15px] text-text">Biblioteca</h2>
            <div className="flex items-center gap-1.5">
              <Pill className="h-9 px-3 text-[13px]" onClick={() => setImporting(true)}>
                <Upload size={14} /> Importar
              </Pill>
              <Pill className="h-9 px-3 text-[13px]" onClick={() => open('new')}>
                <Plus size={14} /> Nuevo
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
            <span className="flex-1 text-warning">Tienes cambios sin guardar en «{draft?.flow.name}».</span>
            <Pill className="h-9" onClick={() => setPending(undefined)}>
              Seguir editando
            </Pill>
            <Pill
              variant="warning"
              className="h-9"
              onClick={() => {
                const t = pending;
                setPending(undefined);
                setDraft(t === 'new' ? newDraft(defaultModel) : draftFromEntry(t));
              }}
            >
              Descartar cambios
            </Pill>
          </div>
        )}
        {draft ? (
          <Editor />
        ) : (
          <Glass className="grid flex-1 place-items-center text-sm text-text-muted">
            <TextInput readOnly value="Elige un flujo de la biblioteca" className="max-w-xs text-center" />
          </Glass>
        )}
      </div>
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
