import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { BookOpen, BrainCircuit, Check, FileText, FolderInput, Plus, Save, Search, StickyNote, Trash2, X } from 'lucide-react';
import type { MemoryEntry, MemorySource } from '@hub/shared';
import { Field, Select, TextArea, TextInput } from '../components/fields';
import { MarkdownView } from '../components/MarkdownView';
import { Count, Glass, Pill, cx } from '../components/primitives';
import { useHub, type ContextTab } from '../state/store';
import { fmt } from '../i18n';

const PromptsTab = lazy(() => import('../components/PromptsTab').then((m) => ({ default: m.PromptsTab })));
const RulesTab = lazy(() => import('../components/RulesTab').then((m) => ({ default: m.RulesTab })));

const SOURCE_META: Record<MemorySource, { label: string; badge: string }> = {
  decision: { label: 'Decisión', badge: 'text-gold' },
  handoff: { label: 'Traspaso', badge: 'text-gemini' },
  note: { label: 'Nota', badge: 'text-blueprint' },
  doc: { label: 'Documento', badge: 'text-text-2' },
  context: { label: 'CONTEXT.md', badge: 'text-warning' },
};

const DATE_OPTIONS: { days?: number; label: string }[] = [
  { days: undefined, label: 'Cualquier fecha' },
  { days: 7, label: 'Últimos 7 días' },
  { days: 30, label: 'Últimos 30 días' },
  { days: 90, label: 'Últimos 90 días' },
];

function fmtDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return fmt.date(t, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Rich GFM Markdown preview for CONTEXT.md using shared XSS-safe MarkdownView. */
function MarkdownPreview({ text }: { text: string }) {
  if (!text.trim()) return <p className="text-sm text-text-muted">CONTEXT.md está vacío.</p>;
  return <MarkdownView content={text} />;
}

/** Modal for importing repo Markdown docs into Context Hub (Fase 8.2). */
function ImportDocsModal({ onClose }: { onClose: () => void }) {
  const candidates = useHub((s) => s.docCandidates);
  const send = useHub((s) => s.send);
  const live = useHub((s) => s.mode === 'live');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    send({ c: 'memory.listDocs' });
  }, [send]);

  useEffect(() => {
    if (candidates && !initialized) {
      setPicked(new Set(candidates.filter((c) => !c.imported).map((c) => c.path)));
      setInitialized(true);
    }
  }, [candidates, initialized]);

  const toggle = (path: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const confirm = () => {
    if (!picked.size || !live) return;
    send({ c: 'memory.importDocs', paths: [...picked] });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Importar documentos al Context Hub"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-40 grid place-items-center bg-bg-deep/75 p-6 backdrop-blur-sm"
    >
      <Glass className="flex max-h-[82vh] w-full max-w-[580px] flex-col gap-4 p-5 !bg-panel-solid/95">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="label-mono">Importar documentos</p>
            <h2 className="mt-1 text-[18px] font-light text-text">Indexa README, docs, ADRs y guías en la memoria local</h2>
            <p className="mt-1 text-[12px] text-text-muted">
              Se trocean por encabezados <code className="font-mono">##</code> y se indexan con embeddings locales (0 tokens). Reimportar un archivo reemplaza sus trozos anteriores.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-text">
            <X size={16} />
          </button>
        </div>

        {!candidates ? (
          <p className="py-6 text-center text-sm text-text-muted">Buscando documentos en el repositorio…</p>
        ) : candidates.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-muted">No encontré README, docs/**/*.md, CLAUDE.md ni ADRs en este repo.</p>
        ) : (
          <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {candidates.map((c) => {
              const checked = picked.has(c.path);
              return (
                <li key={c.path}>
                  <label
                    className={cx(
                      'flex cursor-pointer items-center gap-3 rounded-[12px] border px-3 py-2.5 text-[13px] transition-colors',
                      checked ? 'border-cta/50 bg-glass-hover' : 'border-line hover:bg-glass',
                    )}
                  >
                    <input type="checkbox" checked={checked} onChange={() => toggle(c.path)} className="h-4 w-4 accent-[var(--color-cta)]" />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-text">{c.path}</span>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted">
                      {c.sections} {c.sections === 1 ? 'sección' : 'secciones'} · {c.sizeKb} KB
                    </span>
                    {c.imported && <span className="label-mono shrink-0 !text-gemini">Importado</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex justify-end gap-2">
          <Pill onClick={onClose}>Cancelar</Pill>
          <Pill variant="cta" disabled={!live || picked.size === 0} onClick={confirm}>
            <FolderInput size={15} /> Importar ({picked.size})
          </Pill>
        </div>
      </Glass>
    </div>
  );
}

/** Context Hub: Memoria · Prompts · Reglas (Plan 2 Fase 8, Plan 5 Fase 16). */
export function ContextScreen() {
  const live = useHub((s) => s.mode === 'live');
  const tab = useHub((s) => s.contextTab);
  const setTab = useHub((s) => s.setContextTab);
  const promptCount = useHub((s) => s.prompts.length);
  const ruleCount = useHub((s) => s.rules.length);

  if (!live) {
    return (
      <div className="grid flex-1 place-items-center">
        <Glass className="max-w-md p-8 text-center">
          <BrainCircuit size={28} className="mx-auto text-blueprint" />
          <h1 className="mt-3 text-2xl font-light text-text">Context Hub</h1>
          <p className="mt-2 text-sm text-text-2">El explorador de memoria necesita el orquestador real sobre tu repositorio.</p>
        </Glass>
      </div>
    );
  }

  const tabs: { id: ContextTab; label: string; count?: number }[] = [
    { id: 'memory', label: 'Memoria' },
    { id: 'prompts', label: 'Prompts', count: promptCount },
    { id: 'rules', label: 'Reglas', count: ruleCount },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div role="tablist" aria-label="Secciones del Context Hub" className="flex gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cx('h-9 rounded-full px-3.5 text-[12.5px]', tab === t.id ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 font-mono text-[11px] opacity-70">{t.count}</span>}
          </button>
        ))}
      </div>
      {tab === 'memory' ? (
        <MemoryExplorer />
      ) : (
        <Suspense fallback={<div className="flex-1" />}>{tab === 'prompts' ? <PromptsTab /> : <RulesTab />}</Suspense>
      )}
    </div>
  );
}

/** Explorador de memoria del Context Hub (Plan 2, Fase 8.1–8.2). */
function MemoryExplorer() {
  const entries = useHub((s) => s.memoryEntries);
  const contextMd = useHub((s) => s.contextMd);
  const buildings = useHub((s) => s.buildings);
  const live = useHub((s) => s.mode === 'live');
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const initialModule = useHub((s) => s.memoryFilterModule);
  const initialSelected = useHub((s) => s.memorySelectedId);

  const [source, setSource] = useState<MemorySource | 'all'>('all');
  const [moduleFilter, setModuleFilter] = useState<string>(initialModule ?? '');
  const [days, setDays] = useState<number | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | undefined>(initialSelected);
  const [mode, setMode] = useState<'entry' | 'context' | 'newNote'>('entry');
  const [importOpen, setImportOpen] = useState(false);

  // Sync incoming navigation from MapScreen's BuildingCard (8.3).
  useEffect(() => {
    if (initialModule !== undefined) setModuleFilter(initialModule);
    if (initialSelected) {
      setSelectedId(initialSelected);
      setMode('entry');
    }
  }, [initialModule, initialSelected]);

  // Fetch list or run hybrid search whenever filters/query change.
  useEffect(() => {
    if (!live) return;
    const filter = {
      ...(source !== 'all' ? { source } : {}),
      ...(moduleFilter ? { module: moduleFilter } : {}),
      ...(days ? { days } : {}),
    };
    const timer = setTimeout(
      () => {
        if (query.trim()) send({ c: 'memory.search', query: query.trim(), ...filter });
        else send({ c: 'memory.list', ...filter });
      },
      query.trim() ? 180 : 0,
    );
    return () => clearTimeout(timer);
  }, [live, source, moduleFilter, days, query, send]);

  const selected = useMemo(() => entries.find((e) => e.id === selectedId) ?? entries[0], [entries, selectedId]);

  // Editable form state for selected entry, CONTEXT.md, or new note.
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ctxDraft, setCtxDraft] = useState(contextMd);
  const [ctxTab, setCtxTab] = useState<'edit' | 'preview'>('edit');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteModule, setNoteModule] = useState('');
  const [noteBody, setNoteBody] = useState('');

  useEffect(() => {
    setConfirmDelete(false);
    if (selected) {
      setEditTitle(selected.title);
      setEditBody(selected.body);
    }
  }, [selected?.id, selected?.title, selected?.body]);

  useEffect(() => setCtxDraft(contextMd), [contextMd]);

  const modules = useMemo(() => {
    const set = new Set<string>(buildings.map((b) => b.module));
    for (const e of entries) if (e.module) set.add(e.module);
    return [...set].sort();
  }, [buildings, entries]);

  const saveEntry = () => {
    if (!selected || !live) return;
    if (selected.source === 'context') {
      send({ c: 'memory.update', source: 'context', ref: 'CONTEXT.md', body: editBody });
    } else if (selected.source === 'decision' || selected.source === 'note') {
      send({ c: 'memory.update', source: selected.source, ref: selected.ref, title: editTitle, body: editBody });
    }
  };

  const deleteEntry = () => {
    if (!selected || !live || selected.source === 'context') return;
    if (!confirmDelete) return setConfirmDelete(true);
    send({ c: 'memory.delete', source: selected.source, ref: selected.ref });
    setSelectedId(undefined);
    setConfirmDelete(false);
  };

  const createNote = () => {
    if (!noteTitle.trim() || !noteBody.trim() || !live) return;
    send({ c: 'memory.createNote', title: noteTitle.trim(), body: noteBody.trim(), ...(noteModule ? { module: noteModule } : {}) });
    setNoteTitle('');
    setNoteBody('');
    setNoteModule('');
    setMode('entry');
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4">
      {/* Column 1: Filters & actions */}
      <Glass className="flex w-[240px] shrink-0 flex-col gap-5 overflow-y-auto p-4">
        <div>
          <p className="label-mono flex items-center gap-1.5">
            <BrainCircuit size={13} className="text-blueprint" /> Context Hub
          </p>
          <p className="mt-1 text-[12px] text-text-muted">Memoria híbrida compartida entre todos los agentes.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <p className="label-mono px-1">Tipo</p>
          {(['all', 'decision', 'handoff', 'note', 'doc', 'context'] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={source === t}
              onClick={() => {
                setSource(t);
                setMode(t === 'context' ? 'context' : 'entry');
              }}
              className={cx(
                'flex h-9 items-center justify-between rounded-[11px] border px-3 text-left text-[13px] transition-colors',
                source === t ? 'border-cta/50 bg-glass-hover text-text' : 'border-transparent text-text-2 hover:bg-glass',
              )}
            >
              <span>{t === 'all' ? 'Todo' : SOURCE_META[t].label}</span>
            </button>
          ))}
        </div>

        <Field label="Módulo">
          <Select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} className="h-9 text-[12.5px]">
            <option value="" className="bg-panel-solid">Todos los módulos</option>
            {modules.map((m) => (
              <option key={m} value={m} className="bg-panel-solid">
                {m}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Fecha">
          <Select value={days ?? ''} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : undefined)} className="h-9 text-[12.5px]">
            {DATE_OPTIONS.map((o) => (
              <option key={o.label} value={o.days ?? ''} className="bg-panel-solid">
                {o.label}
              </option>
            ))}
          </Select>
        </Field>

        <div className="mt-auto flex flex-col gap-2 border-t border-line pt-4">
          <Pill variant="cta" className="w-full justify-center" onClick={() => setMode('newNote')}>
            <Plus size={14} /> Nueva nota
          </Pill>
          <Pill className="w-full justify-center" onClick={() => setMode('context')}>
            <FileText size={14} /> Editar CONTEXT.md
          </Pill>
          <Pill className="w-full justify-center" onClick={() => setImportOpen(true)}>
            <FolderInput size={14} /> Importar documentos
          </Pill>
        </div>
      </Glass>

      {/* Column 2: Search + list */}
      <Glass className="flex w-[340px] shrink-0 flex-col gap-3 p-4">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            aria-label="Buscar en el Context Hub"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar (palabras + semántica)…"
            className="glass h-10 w-full rounded-full pl-9 pr-8 text-[13px] text-text placeholder:text-text-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Limpiar búsqueda"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-1">
          <span className="label-mono">{query.trim() ? 'Resultados' : 'Entradas'}</span>
          <Count>{entries.length}</Count>
        </div>

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {entries.length === 0 ? (
            <li className="py-10 text-center text-[13px] text-text-muted">
              {query.trim() ? 'Sin coincidencias para esa búsqueda.' : 'Aún no hay entradas con estos filtros.'}
            </li>
          ) : (
            entries.map((entry) => {
              const active = mode === 'entry' && selected?.id === entry.id;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => {
                      setSelectedId(entry.id);
                      setMode(entry.source === 'context' ? 'context' : 'entry');
                    }}
                    className={cx(
                      'w-full rounded-[14px] border px-3 py-2.5 text-left transition-colors',
                      active ? 'border-cta/50 bg-glass-hover' : 'border-transparent hover:bg-glass',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className={cx('label-mono', SOURCE_META[entry.source].badge)}>{SOURCE_META[entry.source].label}</span>
                      {entry.module && <span className="truncate font-mono text-[10.5px] text-text-muted">· {entry.module}</span>}
                      <span className="ml-auto shrink-0 font-mono text-[10.5px] text-text-muted">{fmtDate(entry.at)}</span>
                    </div>
                    <p className="mt-1 truncate text-[13.5px] text-text">{entry.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[12px] text-text-muted">{entry.body}</p>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </Glass>

      {/* Column 3: Detail / Editor */}
      <Glass className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        {mode === 'context' ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="label-mono !text-warning">CONTEXT.md</p>
                <h2 className="mt-0.5 text-[20px] font-light text-text">Contexto maestro del repositorio</h2>
              </div>
              <div className="flex items-center gap-2">
                <div role="tablist" className="flex gap-1">
                  {(['edit', 'preview'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={ctxTab === t}
                      onClick={() => setCtxTab(t)}
                      className={cx('h-9 rounded-full px-3.5 text-[12.5px]', ctxTab === t ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
                    >
                      {t === 'edit' ? 'Editar' : 'Vista previa'}
                    </button>
                  ))}
                </div>
                <Pill
                  variant="cta"
                  disabled={ctxDraft === contextMd}
                  onClick={() => send({ c: 'memory.update', source: 'context', ref: 'CONTEXT.md', body: ctxDraft })}
                >
                  <Save size={14} /> Guardar
                </Pill>
              </div>
            </div>
            {ctxTab === 'edit' ? (
              <textarea
                aria-label="Contenido de CONTEXT.md"
                spellCheck={false}
                value={ctxDraft}
                onChange={(e) => setCtxDraft(e.target.value)}
                placeholder="# Contexto del proyecto\n\nDescribe convenciones, arquitectura y reglas que todo agente debe seguir…"
                className="min-h-0 flex-1 resize-none rounded-[14px] bg-bg-deep p-4 font-mono text-[13px] leading-relaxed text-text-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-cta/60"
              />
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto rounded-[14px] bg-bg-deep/60 p-5">
                <MarkdownPreview text={ctxDraft} />
              </div>
            )}
          </>
        ) : mode === 'newNote' ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="label-mono flex items-center gap-1.5 !text-blueprint">
                  <StickyNote size={13} /> Nueva nota
                </p>
                <h2 className="mt-0.5 text-[20px] font-light text-text">Guardar conocimiento en el Context Hub</h2>
              </div>
              <Pill onClick={() => setMode('entry')}>Cancelar</Pill>
            </div>
            <Field label="Título">
              <TextInput value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="Ej.: Convención de migraciones" />
            </Field>
            <Field label="Módulo (opcional)">
              <Select value={noteModule} onChange={(e) => setNoteModule(e.target.value)}>
                <option value="" className="bg-panel-solid">General del proyecto</option>
                {modules.map((m) => (
                  <option key={m} value={m} className="bg-panel-solid">
                    {m}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Contenido" className="flex-1">
              <TextArea rows={10} value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Detalle que cualquier agente podrá recuperar con search_memory…" />
            </Field>
            <div className="flex justify-end">
              <Pill variant="cta" disabled={!noteTitle.trim() || !noteBody.trim()} onClick={createNote}>
                <Check size={14} /> Guardar nota
              </Pill>
            </div>
          </>
        ) : selected ? (
          <>
            <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cx('label-mono', SOURCE_META[selected.source].badge)}>{SOURCE_META[selected.source].label}</span>
                  {selected.module && <span className="rounded-full border border-line px-2.5 py-0.5 font-mono text-[11px] text-text-2">{selected.module}</span>}
                  {selected.authorModel && <span className="font-mono text-[11px] text-text-muted">por {selected.authorModel}</span>}
                  <span className="font-mono text-[11px] text-text-muted">{fmtDate(selected.at)}</span>
                </div>
                {!selected.editable && <h2 className="mt-1.5 text-[20px] font-light text-text">{selected.title}</h2>}
                <p className="mt-1 font-mono text-[11px] text-text-muted">{selected.ref}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {selected.taskId && (
                  <Pill onClick={() => openTask(selected.taskId)}>
                    <BookOpen size={14} /> Ver tarea
                  </Pill>
                )}
                {selected.source !== 'context' && (
                  <Pill variant={confirmDelete ? 'warning' : 'glass'} onClick={deleteEntry}>
                    <Trash2 size={14} /> {confirmDelete ? '¿Borrar definitivamente?' : 'Eliminar'}
                  </Pill>
                )}
              </div>
            </div>

            {selected.editable ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3">
                <Field label="Título">
                  <TextInput value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                </Field>
                <Field label="Contenido" className="min-h-0 flex-1">
                  <TextArea rows={12} value={editBody} onChange={(e) => setEditBody(e.target.value)} className="min-h-[220px] flex-1" />
                </Field>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] text-text-muted">Al guardar se reindexa automáticamente para futuras búsquedas.</span>
                  <Pill variant="cta" disabled={!editTitle.trim() || !editBody.trim() || (editTitle === selected.title && editBody === selected.body)} onClick={saveEntry}>
                    <Save size={14} /> Guardar cambios
                  </Pill>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                <div className="rounded-[14px] bg-bg-deep/60 p-4">
                  <MarkdownView content={selected.body} />
                </div>
                {selected.files && selected.files.length > 0 && (
                  <div>
                    <p className="label-mono mb-1.5">Archivos relacionados</p>
                    <ul className="flex flex-wrap gap-1.5">
                      {selected.files.map((f) => (
                        <li key={f} className="rounded-full border border-line px-2.5 py-0.5 font-mono text-[11px] text-text-2">
                          {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="grid flex-1 place-items-center text-center text-sm text-text-muted">
            <div>
              <BrainCircuit size={28} className="mx-auto text-blueprint/70" />
              <p className="mt-3">Elige una entrada de la lista, crea una nota o importa documentos del repositorio.</p>
            </div>
          </div>
        )}
      </Glass>

      {importOpen && <ImportDocsModal onClose={() => setImportOpen(false)} />}
    </div>
  );
}
