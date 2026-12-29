import { memo, useEffect, useMemo, useState } from 'react';
import { Eye,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileCode2,
  Folder,
  FolderOpen,
  GitMerge,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Rows3,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { previewKind } from '@hub/shared';
import type { FileDiff } from '@hub/shared';
import { useHub } from '../state/store';
import { describeMsg, useT } from '../i18n';
import { diffCommentsCommand, diffCommentsPrompt, diffRefreshCommand } from '../agent-text';
import {
  buildFileTree,
  parsePatchLines,
  toSplitRows,
  tokenizeCodeLine,
  type DiffLine,
  type FileTreeNode,
  type TokenKind,
} from './diffSyntax';
import { ModelOptions, Select } from './fields';
import { Pill, cx } from './primitives';
import { roleName } from '../state/roleLabels';

const STATUS_BADGE: Record<FileDiff['status'], { code: string; cls: string }> = {
  added: { code: 'A', cls: 'text-gemini' },
  modified: { code: 'M', cls: 'text-warning' },
  deleted: { code: 'D', cls: 'text-danger' },
  renamed: { code: 'R', cls: 'text-blueprint' },
};

const TOKEN_CLASS: Record<TokenKind, string> = {
  kw: 'text-[#E3A6FF]',
  str: 'text-[#B8DF9F]',
  num: 'text-[#F0B97A]',
  // i18n-ignore class names
  cmt: 'text-text-muted italic',
  type: 'text-[#89C7F5]',
  var: 'text-[#F5B48A]',
};

interface InlineComment {
  id: string;
  file: string;
  line: number;
  side: 'new' | 'old';
  code: string;
  body: string;
}

const HighlightedCode = memo(function HighlightedCode({ text, filePath }: { text: string; filePath: string }) {
  const tokens = useMemo(() => tokenizeCodeLine(text, filePath), [text, filePath]);
  return (
    <>
      {tokens.map((t, i) =>
        t.kind ? (
          <span key={i} className={TOKEN_CLASS[t.kind]}>
            {t.text}
          </span>
        ) : (
          <span key={i}>{t.text}</span>
        ),
      )}
    </>
  );
});

/** Reused by ArenaView for compact unified patch display, now with syntax highlighting. */
export function PatchLines({ patch, filePath = 'file.ts' }: { patch: string; filePath?: string }) {
  const lines = useMemo(() => parsePatchLines(patch), [patch]);
  return (
    <pre className="min-w-max font-mono text-[12px] leading-[1.6] [font-variant-ligatures:none]">
      {lines.map((l) => (
        <div
          key={l.key}
          className={cx(
            'flex px-3',
            l.kind === 'hunk' && 'mt-2 bg-blueprint/10 py-0.5 text-blueprint first:mt-0',
            l.kind === 'add' && 'bg-gemini/12',
            l.kind === 'del' && 'bg-danger/12',
          )}
        >
          {l.kind === 'hunk' ? (
            <span>{l.text}</span>
          ) : (
            <>
              <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                {l.oldLine ?? ''}
              </span>
              <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                {l.newLine ?? ''}
              </span>
              <span
                className={cx(
                  'w-4 shrink-0 select-none text-center',
                  l.kind === 'add' ? 'text-gemini' : l.kind === 'del' ? 'text-danger' : 'text-text-muted/40',
                )}
              >
                {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
              </span>
              <span className="text-text-2">
                <HighlightedCode text={l.text} filePath={filePath} />
              </span>
            </>
          )}
        </div>
      ))}
    </pre>
  );
}

function FileTreeItem({
  node,
  depth,
  selectedPath,
  collapsed,
  commentCounts,
  onToggleDir,
  onSelectFile,
}: {
  node: FileTreeNode;
  depth: number;
  selectedPath?: string;
  collapsed: Set<string>;
  commentCounts: Map<string, number>;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  if (node.file) {
    const f = node.file;
    const active = f.path === selectedPath;
    const st = STATUS_BADGE[f.status];
    const cCount = commentCounts.get(f.path) ?? 0;
    return (
      <li>
        <button
          type="button"
          aria-current={active || undefined}
          title={f.path}
          onClick={() => onSelectFile(f.path)}
          style={{ paddingLeft: `${depth * 12 + 10}px` }}
          className={cx(
            'flex w-full items-center gap-1.5 rounded-[9px] py-1.5 pr-2.5 text-left transition-colors',
            // i18n-ignore class names
            active ? 'bg-cta/14 text-text' : 'text-text-2 hover:bg-glass-hover hover:text-text',
          )}
        >
          <FileCode2 size={13} className="shrink-0 text-text-muted" />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{node.name}</span>
          {cCount > 0 && (
            <span className="shrink-0 rounded-full bg-blueprint/20 px-1.5 py-0.5 font-mono text-[9.5px] text-blueprint">
              {cCount}
            </span>
          )}
          <span className={cx('shrink-0 font-mono text-[10.5px] font-medium', st.cls)}>{st.code}</span>
          <span className="shrink-0 font-mono text-[10px] text-gemini">+{f.additions}</span>
          <span className="shrink-0 font-mono text-[10px] text-danger">−{f.deletions}</span>
        </button>
      </li>
    );
  }

  const isClosed = collapsed.has(node.path);
  return (
    <li>
      <button
        type="button"
        onClick={() => onToggleDir(node.path)}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className="flex w-full items-center gap-1.5 rounded-[9px] py-1.5 pr-2 text-left text-text-muted transition-colors hover:bg-glass hover:text-text-2"
      >
        {isClosed ? <ChevronRight size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}
        {isClosed ? <Folder size={13} className="shrink-0 text-gold/70" /> : <FolderOpen size={13} className="shrink-0 text-gold/80" />}
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{node.name}</span>
      </button>
      {!isClosed && (
        <ul>
          {node.children.map((ch) => (
            <FileTreeItem
              key={`${ch.file ? 'f' : 'd'}:${ch.path}`}
              node={ch}
              depth={depth + 1}
              selectedPath={selectedPath}
              collapsed={collapsed}
              commentCounts={commentCounts}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * IDE-grade Diff View (SPEC §12.1 #7 + Plan 4 Fase 12.1):
 * Split/Unified toggle, collapsible file tree, syntax highlighting and inline review comments sent directly to the agent.
 */
export function DiffView() {
  const t = useT();
  const taskId = useHub((s) => s.diffTaskId);
  const diff = useHub((s) => (s.diffTaskId ? s.diffs[s.diffTaskId] : undefined));
  const task = useHub((s) => s.tasks.find((t) => t.id === s.diffTaskId));
  const scope = diff?.scope?.kind === 'step' ? diff.scope : undefined;
  const models = useHub((s) => s.models);
  const running = useHub((s) => s.runs.some((r) => r.taskId === s.diffTaskId && r.status === 'running'));
  const stepCp = useHub((s) => (s.diffs[s.diffTaskId ?? '']?.scope ? s.workflows.find((w) => w.id === s.diffs[s.diffTaskId ?? '']?.scope?.workflowRunId)?.checkpoint : undefined));
  const openDiff = useHub((s) => s.openDiff);
  const openPreview = useHub((s) => s.openPreview);
  const openTask = useHub((s) => s.openTask);
  const send = useHub((s) => s.send);
  const [file, setFile] = useState<string>();
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('split');
  const [fileQuery, setFileQuery] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resolveModel, setResolveModel] = useState('');
  const [comments, setComments] = useState<InlineComment[]>([]);
  const [composing, setComposing] = useState<{ line: number; side: 'new' | 'old'; code: string; key: string }>();
  const [commentDraft, setCommentDraft] = useState('');

  useEffect(() => {
    if (task?.model.model) setResolveModel(task.model.model);
  }, [task?.id, task?.model.model]);

  const lastToast = useHub((s) => s.toasts.at(-1)?.id);
  useEffect(() => setBusy(false), [lastToast]);

  useEffect(() => {
    setFile(useHub.getState().diffFile);
    setConfirmDiscard(false);
    setBusy(false);
    setComposing(undefined);
    setCommentDraft('');
  }, [taskId, diff]);

  useEffect(() => {
    setComments([]);
    setFileQuery('');
    setCollapsedDirs(new Set());
  }, [taskId]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (composing) setComposing(undefined);
      else openDiff(undefined);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [openDiff, composing]);

  const filteredFiles = useMemo(() => {
    const list = diff?.files ?? [];
    const q = fileQuery.trim().toLowerCase();
    return q ? list.filter((f) => f.path.toLowerCase().includes(q)) : list;
  }, [diff?.files, fileQuery]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);
  const commentCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments) m.set(c.file, (m.get(c.file) ?? 0) + 1);
    return m;
  }, [comments]);

  const shown = diff?.files.find((f) => f.path === file) ?? filteredFiles[0] ?? diff?.files[0];
  const parsedLines = useMemo(() => (shown?.patch ? parsePatchLines(shown.patch) : []), [shown?.patch]);
  const splitRows = useMemo(() => (viewMode === 'split' ? toSplitRows(parsedLines) : []), [viewMode, parsedLines]);

  if (!taskId) return null;
  const gone = file && diff?.available && !diff.files.some((f) => f.path === file) ? file : undefined;

  const adds = diff?.files.reduce((a, f) => a + f.additions, 0) ?? 0;
  const dels = diff?.files.reduce((a, f) => a + f.deletions, 0) ?? 0;

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openComposer = (l: DiffLine) => {
    if (l.kind === 'hunk') return;
    const lineNum = l.newLine ?? l.oldLine ?? 1;
    const side: 'new' | 'old' = l.newLine !== undefined ? 'new' : 'old';
    setComposing({ line: lineNum, side, code: l.text.trim(), key: l.key });
    setCommentDraft('');
  };

  const saveComment = () => {
    if (!composing || !shown || !commentDraft.trim()) return;
    setComments((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        file: shown.path,
        line: composing.line,
        side: composing.side,
        code: composing.code,
        body: commentDraft.trim(),
      },
    ]);
    setComposing(undefined);
    setCommentDraft('');
  };

  const sendCommentsToAgent = () => {
    if (!comments.length) return;
    const bullets = comments
      .map((c) => `- \`${c.file}:${c.line}\`${c.code ? ` (\`${c.code.slice(0, 80)}\`)` : ''}: ${c.body}`)
      .join('\n');
    const prompt = diffCommentsPrompt(task?.title ?? taskId, bullets);
    send(diffCommentsCommand(taskId, prompt, scope));
    setComments([]);
    openDiff(undefined);
    openTask(taskId);
  };

  const fileComments = shown ? comments.filter((c) => c.file === shown.path) : [];
  const commentsAt = (line?: number, side?: 'new' | 'old') =>
    line === undefined ? [] : fileComments.filter((c) => c.line === line && (!side || c.side === side));

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[rgb(10_8_6/0.68)] p-6"
      onMouseDown={(e) => e.target === e.currentTarget && openDiff(undefined)}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('diff.ariaLabel', { title: task?.title ?? taskId })}
        className="flex h-full max-h-[880px] w-full max-w-[1360px] flex-col overflow-hidden rounded-[var(--radius-canvas)] border border-line-strong bg-panel-solid shadow-2xl animate-[menu-in_.11s_ease-out]"
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="label-mono">
              {scope ? t('diff.stepHeading', { n: scope.step + 1, step: stepCp?.role && stepCp.step === scope.step ? roleName(stepCp.role) : scope.label }) : diff?.available ? `${diff.branch} → ${diff.target}` : t('diff.heading')} · {t('diff.fileCount', { n: diff?.files.length ?? 0 })} ·{' '}
              <span className="text-gemini">+{adds}</span> <span className="text-danger">−{dels}</span>
            </p>
            <h2 className="mt-0.5 truncate text-[18px] font-light text-text">{task?.title}</h2>
          </div>

          {diff?.available && diff.files.length > 0 && (
            <div className="flex items-center rounded-full border border-line bg-surface p-0.5 text-xs" role="group" aria-label={t('diff.modeLabel')}>
              <button
                type="button"
                aria-pressed={viewMode === 'split'}
                onClick={() => setViewMode('split')}
                className={cx(
                  'inline-flex h-8 items-center gap-1.5 rounded-full px-3 transition-colors',
                  viewMode === 'split' ? 'bg-cta text-cta-text font-medium' : 'text-text-2 hover:text-text',
                )}
              >
                <Columns2 size={13} /> {t('diff.split')}
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'unified'}
                onClick={() => setViewMode('unified')}
                className={cx(
                  'inline-flex h-8 items-center gap-1.5 rounded-full px-3 transition-colors',
                  viewMode === 'unified' ? 'bg-cta text-cta-text font-medium' : 'text-text-2 hover:text-text',
                )}
              >
                <Rows3 size={13} /> {t('diff.unified')}
              </button>
            </div>
          )}

          {comments.length > 0 && (
            <Pill
              variant="cta"
              disabled={running}
              onClick={sendCommentsToAgent}
              title={t('diff.sendFixesTitle')}
              className="h-9 text-xs"
            >
              <Send size={13} /> {t('diff.sendFixes', { n: comments.length })}
            </Pill>
          )}

          <Pill aria-label={t('diff.refresh')} onClick={() => send(diffRefreshCommand(taskId, scope))} className="w-11 !px-0">
            <RefreshCw size={14} />
          </Pill>

          {diff?.available && !scope && (
            <>
              <Pill
                variant={confirmDiscard ? 'warning' : 'glass'}
                disabled={running || busy}
                className="h-9 text-xs"
                onClick={() => {
                  if (!confirmDiscard) return setConfirmDiscard(true);
                  setBusy(true);
                  send({ c: 'task.discard', taskId });
                }}
              >
                <Trash2 size={14} /> {confirmDiscard ? t('diff.confirmDiscard') : t('diff.discard')}
              </Pill>
              <Pill
                variant="cta"
                disabled={running || busy || diff.files.length === 0}
                title={running ? t('diff.waitForRun') : undefined}
                className="h-9 text-xs"
                onClick={() => {
                  setBusy(true);
                  send({ c: 'task.merge', taskId });
                }}
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <GitMerge size={14} />} {t('diff.mergeInto', { target: diff.target ?? '' })}
              </Pill>
            </>
          )}

          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => openDiff(undefined)}
            className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text"
          >
            <X size={17} />
          </button>
        </header>

        {diff?.conflicts && diff.conflicts.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-warning/40 bg-warning/10 px-6 py-3 text-[12.5px]">
            <AlertTriangle size={16} className="shrink-0 text-warning" />
            <p className="min-w-0 flex-1 text-warning">
              {t('diff.conflictsBefore')}<span className="font-mono">{diff.target}</span>:{' '}
              <span className="font-mono text-text">{diff.conflicts.join(', ')}</span>
            </p>
            <Select
              aria-label={t('diff.resolveModelLabel')}
              value={resolveModel}
              onChange={(e) => setResolveModel(e.target.value)}
              className="h-9 max-w-[220px]"
            >
              <ModelOptions models={models} value={resolveModel} />
            </Select>
            <Pill
              variant="cta"
              className="h-9 text-[12.5px]"
              disabled={running || busy}
              onClick={() => {
                setBusy(true);
                send({ c: 'task.resolveConflicts', taskId, ...(resolveModel ? { model: resolveModel } : {}) });
              }}
            >
              {running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {running ? t('diff.resolving') : t('diff.resolveWithAgent')}
            </Pill>
          </div>
        )}

        {!diff ? (
          <p className="m-auto flex items-center gap-2 text-sm text-text-muted">
            <Loader2 size={15} className="animate-spin" /> {t('common.computingDiff')}
          </p>
        ) : !diff.available ? (
          <p className="m-auto max-w-md text-center text-sm text-text-2">{describeMsg(diff.reasonMsg, diff.reason ?? '')}</p>
        ) : diff.files.length === 0 ? (
          <p className="m-auto text-sm text-text-muted">{t('diff.emptyWorktree')}</p>
        ) : (
          <div className="flex min-h-0 flex-1">
            <aside className="flex w-[290px] shrink-0 flex-col border-r border-line bg-bg/40" aria-label={t('diff.treeLabel')}>
              <div className="border-b border-line p-2">
                <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-2.5">
                  <Search size={12} className="text-text-muted" />
                  <input
                    value={fileQuery}
                    onChange={(e) => setFileQuery(e.target.value)}
                    placeholder={t('diff.filterFiles')}
                    className="h-8 min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-text placeholder:text-text-muted focus:outline-none"
                  />
                  {fileQuery && (
                    <button type="button" onClick={() => setFileQuery('')} className="text-text-muted hover:text-text">
                      <X size={11} />
                    </button>
                  )}
                </div>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {tree.map((node) => (
                  <FileTreeItem
                    key={`${node.file ? 'f' : 'd'}:${node.path}`}
                    node={node}
                    depth={0}
                    selectedPath={shown?.path}
                    collapsed={collapsedDirs}
                    commentCounts={commentCounts}
                    onToggleDir={toggleDir}
                    onSelectFile={(p) => {
                      setFile(p);
                      setComposing(undefined);
                    }}
                  />
                ))}
              </ul>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col bg-bg-deep">
              {shown && (
                <div className="flex items-center justify-between gap-3 border-b border-line bg-surface/50 px-4 py-2 font-mono text-[12px]">
                  <span className="min-w-0 truncate text-text">{shown.path}</span>
                  {previewKind(shown.path) && (
                    <button type="button" onClick={() => openPreview(taskId, shown.path)} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-line px-3 text-[11px] text-text-2 hover:text-text">
                      <Eye size={12} /> {t('preview.open')}
                    </button>
                  )}
                  <span className="shrink-0 text-[11px] text-text-muted">
                    {t('diff.hintBefore')}<span className="text-blueprint">+</span>{t('diff.hintAfter')}
                  </span>
                </div>
              )}

              {gone && <p className="break-words border-b border-line px-5 py-2 text-[12px] text-warning">{t('diff.fileGone', { file: gone })}</p>}
              <div className="min-h-0 flex-1 overflow-auto py-2">
                {shown?.binary ? (
                  <p className="p-6 text-sm text-text-muted">{t('diff.binary')}</p>
                ) : viewMode === 'unified' ? (
                  <div className="min-w-max font-mono text-[12px] leading-[1.6] [font-variant-ligatures:none]">
                    {parsedLines.map((l) => {
                      const lineNum = l.newLine ?? l.oldLine;
                      const side: 'new' | 'old' = l.newLine !== undefined ? 'new' : 'old';
                      const hereComments = l.kind === 'hunk' ? [] : commentsAt(lineNum, side);
                      const isComposingHere = composing?.key === l.key;
                      return (
                        <div key={l.key}>
                          <div
                            className={cx(
                              'group flex items-stretch px-2',
                              l.kind === 'hunk' && 'mt-2 bg-blueprint/12 py-0.5 text-blueprint first:mt-0',
                              l.kind === 'add' && 'bg-gemini/12',
                              l.kind === 'del' && 'bg-danger/12',
                            )}
                          >
                            {l.kind === 'hunk' ? (
                              <span className="px-2">{l.text}</span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  title={t('diff.addCommentTitle')}
                                  onClick={() => openComposer(l)}
                                  className="mr-1 grid w-5 shrink-0 place-items-center text-blueprint opacity-0 transition-opacity hover:text-white group-hover:opacity-100"
                                >
                                  <MessageSquarePlus size={12} />
                                </button>
                                <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                                  {l.oldLine ?? ''}
                                </span>
                                <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                                  {l.newLine ?? ''}
                                </span>
                                <span
                                  className={cx(
                                    'w-4 shrink-0 select-none text-center',
                                    l.kind === 'add' ? 'text-gemini' : l.kind === 'del' ? 'text-danger' : 'text-text-muted/40',
                                  )}
                                >
                                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
                                </span>
                                <span className="whitespace-pre pr-4 text-text-2">
                                  <HighlightedCode text={l.text} filePath={shown?.path ?? ''} />
                                </span>
                              </>
                            )}
                          </div>
                          {hereComments.map((c) => (
                            <div
                              key={c.id}
                              className="mx-6 my-1.5 flex items-start justify-between gap-3 rounded-[10px] border border-blueprint/40 bg-blueprint/10 px-3 py-2 font-sans text-[12.5px] text-text"
                            >
                              <p className="min-w-0 flex-1 whitespace-pre-wrap">{c.body}</p>
                              <button
                                type="button"
                                aria-label={t('diff.deleteComment')}
                                onClick={() => setComments((prev) => prev.filter((x) => x.id !== c.id))}
                                className="text-text-muted hover:text-danger"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          ))}
                          {isComposingHere && (
                            <InlineCommentBox
                              line={composing.line}
                              value={commentDraft}
                              onChange={setCommentDraft}
                              onSave={saveComment}
                              onCancel={() => setComposing(undefined)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="min-w-[820px] font-mono text-[12px] leading-[1.6] [font-variant-ligatures:none]">
                    {splitRows.map((row, idx) => {
                      if (row.hunk) {
                        return (
                          <div key={`h:${idx}`} className="mt-2 bg-blueprint/12 px-4 py-0.5 text-blueprint first:mt-0">
                            {row.hunk}
                          </div>
                        );
                      }
                      const targetLine = row.right ?? row.left;
                      const targetNum = targetLine?.newLine ?? targetLine?.oldLine;
                      const targetSide: 'new' | 'old' = targetLine?.newLine !== undefined ? 'new' : 'old';
                      const hereComments = commentsAt(targetNum, targetSide);
                      const isComposingHere =
                        (row.left && composing?.key === row.left.key) || (row.right && composing?.key === row.right.key);
                      return (
                        <div key={`r:${idx}`}>
                          <div className="grid grid-cols-2 divide-x divide-line/60">
                            <SplitCell line={row.left} filePath={shown?.path ?? ''} side="old" onComment={openComposer} />
                            <SplitCell line={row.right} filePath={shown?.path ?? ''} side="new" onComment={openComposer} />
                          </div>
                          {hereComments.map((c) => (
                            <div
                              key={c.id}
                              className="mx-6 my-1.5 flex items-start justify-between gap-3 rounded-[10px] border border-blueprint/40 bg-blueprint/10 px-3 py-2 font-sans text-[12.5px] text-text"
                            >
                              <p className="min-w-0 flex-1 whitespace-pre-wrap">
                                <span className="mr-2 font-mono text-[11px] text-blueprint">L{c.line}</span>
                                {c.body}
                              </p>
                              <button
                                type="button"
                                aria-label={t('diff.deleteComment')}
                                onClick={() => setComments((prev) => prev.filter((x) => x.id !== c.id))}
                                className="text-text-muted hover:text-danger"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          ))}
                          {isComposingHere && composing && (
                            <InlineCommentBox
                              line={composing.line}
                              value={commentDraft}
                              onChange={setCommentDraft}
                              onSave={saveComment}
                              onCancel={() => setComposing(undefined)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {shown?.truncated && (
                  <p className="px-4 pt-2 text-[12px] text-warning">{t('diff.truncated')}</p>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function SplitCell({
  line,
  filePath,
  side,
  onComment,
}: {
  line?: DiffLine;
  filePath: string;
  side: 'old' | 'new';
  onComment: (l: DiffLine) => void;
}) {
  const t = useT();
  if (!line) return <div className="bg-bg/35" />;
  const num = side === 'old' ? line.oldLine : line.newLine;
  return (
    <div
      className={cx(
        'group flex min-w-0 items-stretch px-2',
        line.kind === 'add' && 'bg-gemini/12',
        line.kind === 'del' && 'bg-danger/12',
      )}
    >
      <button
        type="button"
        title={t('diff.addCommentTitle')}
        onClick={() => onComment(line)}
        className="mr-1 grid w-4 shrink-0 place-items-center text-blueprint opacity-0 transition-opacity hover:text-white group-hover:opacity-100"
      >
        <MessageSquarePlus size={12} />
      </button>
      <span className="w-9 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">{num ?? ''}</span>
      <span
        className={cx(
          'w-3.5 shrink-0 select-none text-center',
          line.kind === 'add' ? 'text-gemini' : line.kind === 'del' ? 'text-danger' : 'text-text-muted/40',
        )}
      >
        {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
      </span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all pr-2 text-text-2">
        <HighlightedCode text={line.text} filePath={filePath} />
      </span>
    </div>
  );
}

function InlineCommentBox({
  line,
  value,
  onChange,
  onSave,
  onCancel,
}: {
  line: number;
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="mx-6 my-2 flex flex-col gap-2 rounded-[12px] border border-blueprint/50 bg-surface p-3 font-sans shadow-lg">
      <div className="flex items-center justify-between">
        <span className="label-mono !text-blueprint">{t('diff.commentOnLine', { line })}</span>
        <button type="button" onClick={onCancel} className="text-text-muted hover:text-text">
          <X size={13} />
        </button>
      </div>
      <textarea
        autoFocus
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            onSave();
          }
        }}
        placeholder={t('diff.commentPlaceholder')}
        className="rounded-[10px] border border-line bg-bg-deep p-2.5 text-[12.5px] text-text placeholder:text-text-muted focus:border-blueprint focus:outline-none"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-7 rounded-full border border-line px-3 text-xs text-text-2 hover:bg-glass-hover"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          disabled={!value.trim()}
          onClick={onSave}
          className="h-7 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text hover:opacity-90 disabled:opacity-40"
        >
          {t('diff.addComment')}
        </button>
      </div>
    </div>
  );
}
