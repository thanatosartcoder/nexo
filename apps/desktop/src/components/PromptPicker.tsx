import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MessageSquareText } from 'lucide-react';
import type { ReusablePrompt } from '@hub/shared';
import { extractPromptVariables, renderPromptTemplate } from '@hub/shared';
import { matchesLibraryQuery, useApplicableLibrary } from '../state/library';
import { useHub } from '../state/store';
import { useT } from '../i18n';
import { cx } from './primitives';

/** Builtin {{variables}} the caller knows; unknown ones stay as placeholders. */
export interface PromptContext {
  tarea?: string;
  descripcion?: string;
  rama?: string;
  repo?: string;
  modulo?: string;
}

export interface PromptPick {
  text: string;
  ruleSlugs: string[];
  prompt: ReusablePrompt;
}

const POPOVER = 'absolute top-full z-50 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2 shadow-2xl animate-[menu-in_.11s_ease-out]';
const SMALL_INPUT =
  'h-8 w-full rounded-[10px] border border-line bg-surface px-2.5 text-xs text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60';

/** `/query` typed at the start of the caret's line; undefined when the caret isn't in one. */
export function detectSlashTrigger(value: string, caret: number): { start: number; end: number; query: string } | undefined {
  const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
  const m = /^\/([a-z0-9-]{0,48})$/i.exec(value.slice(lineStart, caret));
  return m ? { start: lineStart, end: caret, query: m[1]!.toLowerCase() } : undefined;
}

/** Appends a block to existing text, separated by a blank line. */
export function appendPromptText(current: string, text: string): string {
  return current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
}

/** Picking a prompt: asks for custom variables first when it has any, then reports the rendered text. */
function usePromptChooser(context: PromptContext | undefined, onPick: (pick: PromptPick) => void) {
  const send = useHub((s) => s.send);
  const [pending, setPending] = useState<ReusablePrompt>();

  const finish = (prompt: ReusablePrompt, custom: Record<string, string> = {}) => {
    const text = renderPromptTemplate(prompt.body, { ...context, ...custom });
    send({ c: 'prompt.markUsed', id: prompt.id });
    setPending(undefined);
    onPick({ text, ruleSlugs: prompt.ruleSlugs, prompt });
  };

  const choose = (prompt: ReusablePrompt) => {
    if (extractPromptVariables(prompt.body).some((v) => !v.builtin)) setPending(prompt);
    else finish(prompt);
  };

  return { pending, choose, finish, cancel: () => setPending(undefined) };
}

function PromptList({ prompts, cursor, onHover, onChoose }: { prompts: ReusablePrompt[]; cursor: number; onHover: (i: number) => void; onChoose: (p: ReusablePrompt) => void }) {
  const t = useT();
  if (!prompts.length) {
    return <p className="px-3 py-4 text-center text-xs text-text-muted">{t('context.picker.noPrompts')}</p>;
  }
  return (
    <ul role="listbox" className="max-h-64 overflow-y-auto">
      {prompts.map((p, i) => (
        <li key={p.id}>
          <button
            type="button"
            role="option"
            aria-selected={i === cursor}
            onMouseEnter={() => onHover(i)}
            // mousedown keeps the textarea's focus and caret for the slash menu.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(p)}
            className={cx('flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors', i === cursor ? 'bg-glass-hover text-text' : 'text-text-2 hover:bg-glass')}
          >
            <MessageSquareText size={15} className={cx('shrink-0', i === cursor ? 'text-cta' : 'text-text-muted')} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] text-text">{p.title}</span>
              <span className="block truncate text-[11.5px] text-text-muted">
                /{p.slug}
                {p.ruleSlugs.length ? ` · ${t('context.ruleCount', { n: p.ruleSlugs.length })}` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One input per custom {{variable}}, prefilled with its default, plus a live preview. */
function VariableForm({
  prompt,
  context,
  onInsert,
  onCancel,
}: {
  prompt: ReusablePrompt;
  context?: PromptContext;
  onInsert: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const vars = useMemo(() => extractPromptVariables(prompt.body).filter((v) => !v.builtin), [prompt.body]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(vars.map((v) => [v.name, v.defaultValue ?? ''])));
  const preview = renderPromptTemplate(prompt.body, { ...context, ...values });
  const submit = () => onInsert(values);

  return (
    <div
      className="flex flex-col gap-2 p-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          submit();
        }
      }}
    >
      <span className="label-mono truncate">{prompt.title}</span>
      {vars.map((v, i) => (
        <label key={v.name} className="flex flex-col gap-1">
          <span className="font-mono text-[11px] text-text-muted">{v.name}</span>
          <input
            autoFocus={i === 0}
            value={values[v.name] ?? ''}
            onChange={(e) => setValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
            placeholder={v.defaultValue ?? ''}
            className={SMALL_INPUT}
          />
        </label>
      ))}
      <p className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-[10px] border border-line bg-surface px-3 py-2 text-xs text-text-2">{preview}</p>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={onCancel} className="rounded-full px-3 py-1 text-xs text-text-muted hover:bg-glass-hover hover:text-text">
          {t('common.cancel')}
        </button>
        <button type="button" onClick={submit} className="rounded-full bg-cta px-3 py-1 text-xs font-medium text-cta-text hover:opacity-90">
          {t('context.picker.insert')}
        </button>
      </div>
    </div>
  );
}

/** Compact «/ Prompt» button with a searchable popover of the prompts that apply to the active repo. */
export function PromptPickerButton({ context, onSelect, align = 'left' }: { context?: PromptContext; onSelect: (pick: PromptPick) => void; align?: 'left' | 'right' }) {
  const t = useT();
  const { prompts } = useApplicableLibrary();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const chooser = usePromptChooser(context, (pick) => {
    setOpen(false);
    onSelect(pick);
  });
  const visible = useMemo(() => prompts.filter((p) => matchesLibraryQuery(p, query)), [prompts, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    chooser.cancel();
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => setCursor(0), [query]);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        title={t('context.picker.buttonTitle')}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-0.5 rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-text-muted transition-colors hover:border-line-strong hover:text-text"
      >
        {/* i18n-ignore slash-command label, same in every language */}
        / Prompt
      </button>
      {open && (
        <div className={cx(POPOVER, align === 'right' ? 'right-0' : 'left-0')}>
          {chooser.pending ? (
            <VariableForm prompt={chooser.pending} context={context} onInsert={(v) => chooser.finish(chooser.pending!, v)} onCancel={chooser.cancel} />
          ) : (
            <>
              <input
                autoFocus
                aria-label={t('context.prompts.searchAria')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => Math.min(visible.length - 1, c + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => Math.max(0, c - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    const p = visible[cursor];
                    if (p) chooser.choose(p);
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setOpen(false);
                  }
                }}
                placeholder={t('context.picker.searchPlaceholder')}
                className={SMALL_INPUT}
              />
              <div className="mt-1.5">
                <PromptList prompts={visible} cursor={cursor} onHover={setCursor} onChoose={chooser.choose} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Popover shown while the caret's line in `inputRef` starts with `/query` (Plan 5, Fase 16).
 * Arrows / Enter / Escape are captured on the field; the picked prompt replaces the `/query` text.
 * The field's parent must be `relative`.
 */
export function SlashPromptMenu({
  inputRef,
  value,
  onChange,
  context,
  onRules,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  context?: PromptContext;
  onRules?: (slugs: string[]) => void;
}) {
  const { prompts } = useApplicableLibrary();
  const [caret, setCaret] = useState<number>();
  const [cursor, setCursor] = useState(0);
  /** Line start the user dismissed with Escape; the menu stays closed for it. */
  const [dismissed, setDismissed] = useState<number>();

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const sync = () => setCaret(document.activeElement === el ? el.selectionStart : undefined);
    const blur = () => setCaret(undefined);
    el.addEventListener('input', sync);
    el.addEventListener('click', sync);
    el.addEventListener('keyup', sync);
    el.addEventListener('focus', sync);
    el.addEventListener('blur', blur);
    return () => {
      el.removeEventListener('input', sync);
      el.removeEventListener('click', sync);
      el.removeEventListener('keyup', sync);
      el.removeEventListener('focus', sync);
      el.removeEventListener('blur', blur);
    };
  }, [inputRef]);

  const liveTrigger = caret !== undefined && caret <= value.length ? detectSlashTrigger(value, caret) : undefined;
  /** While the variables form has focus the field is blurred: keep the `/query` range it will replace. */
  const frozenRef = useRef<ReturnType<typeof detectSlashTrigger>>(undefined);
  const visible = useMemo(
    () => (liveTrigger ? prompts.filter((p) => p.slug.startsWith(liveTrigger.query) || matchesLibraryQuery(p, liveTrigger.query)).slice(0, 8) : []),
    [prompts, liveTrigger?.query], // eslint-disable-line react-hooks/exhaustive-deps
  );

  let trigger = liveTrigger;
  const insert = (pick: PromptPick) => {
    if (!trigger) return;
    const next = value.slice(0, trigger.start) + pick.text + value.slice(trigger.end);
    onChange(next);
    if (pick.ruleSlugs.length) onRules?.(pick.ruleSlugs);
    const pos = trigger.start + pick.text.length;
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };
  const chooser = usePromptChooser(context, insert);
  if (chooser.pending) trigger = frozenRef.current;
  const choose = (p: ReusablePrompt) => {
    frozenRef.current = liveTrigger;
    chooser.choose(p);
  };
  const open = !!trigger && trigger.start !== dismissed && (visible.length > 0 || !!chooser.pending);

  useEffect(() => setCursor(0), [trigger?.query]);
  useEffect(() => {
    if (!trigger) {
      setDismissed(undefined);
      chooser.cancel();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!trigger]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el || !open || chooser.pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') setCursor((c) => Math.min(visible.length - 1, c + 1));
      else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1));
      else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
        const p = visible[cursor];
        if (p) choose(p);
      } else if (e.key === 'Escape') setDismissed(trigger!.start);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('keydown', onKey, true);
    return () => el.removeEventListener('keydown', onKey, true);
  }, [inputRef, open, visible, cursor, chooser, trigger, choose]);

  if (!open) return null;
  return (
    <div className={cx(POPOVER, 'left-0')}>
      {chooser.pending ? (
        <VariableForm prompt={chooser.pending} context={context} onInsert={(v) => chooser.finish(chooser.pending!, v)} onCancel={chooser.cancel} />
      ) : (
        <PromptList prompts={visible} cursor={cursor} onHover={setCursor} onChoose={choose} />
      )}
    </div>
  );
}
