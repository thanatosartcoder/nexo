import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { CheckpointView, WorkflowView } from '@hub/shared';
import { CheckpointCard } from './CheckpointCard';
import { StepFields } from './StepFields';
import { FlowSection } from './TaskDrawer';
import { useHub } from '../state/store';
import { setLocale } from '../i18n';

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };

const file = (i: number) => ({ path: `src/f${i}.ts`, status: 'modified' as const, additions: i, deletions: 1 });

function make(cp: Partial<CheckpointView> = {}): WorkflowView & { checkpoint: CheckpointView } {
  return {
    slug: 'f',
    name: 'Flow',
    module: 'm',
    taskId: 't1',
    id: 'wf1',
    status: 'waiting_approval',
    step: 0,
    steps: [{ role: 'implementer', state: 'done' }, { role: 'reviewer', state: 'pending' }],
    checkpoint: {
      step: 0,
      label: 'Implementer',
      role: 'implementer',
      tokens: 1200,
      handoff: { done: ['Hizo A'], pending: ['Falta B'] },
      next: { step: 1, label: 'Reviewer', role: 'reviewer', editable: true },
      at: '2026-12-28T10:00:00Z',
      ...cp,
    },
  } as never;
}

describe('<CheckpointCard>', () => {
  beforeEach(() => setLocale('es'));
  afterEach(() => Object.assign(initial, saved));

  it('shows the title, done/pending items, 8 files and the overflow', () => {
    const out = renderToString(<CheckpointCard wf={make({ files: Array.from({ length: 12 }, (_, i) => file(i)).slice(0, 12), filesTotal: 12 })} live />);
    expect(out).toContain('Paso 1 de 2');
    expect(out).toContain('Hizo A');
    expect(out).toContain('Falta B');
    expect(out).toContain('src/f7.ts');
    expect(out).not.toContain('src/f8.ts');
    expect(out).toContain('y 4 más');
  });
  it('disables redo while the note is empty', () => {
    const out = renderToString(<CheckpointCard wf={make()} live />);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Rehacer este paso/);
  });
  it('offers editing the next step only when it is editable', () => {
    expect(renderToString(<CheckpointCard wf={make()} live />)).toContain('Editar');
    const out = renderToString(<CheckpointCard wf={make({ next: { step: 1, label: 'Reviewer', role: 'reviewer', editable: false } })} live />);
    expect(out).not.toContain('Editar');
    expect(out).toContain('Saltar');
  });
  it('shows "no changes" for [] and no files section for undefined', () => {
    expect(renderToString(<CheckpointCard wf={make({ files: [], filesTotal: 0 })} live />)).toContain('Sin cambios en archivos');
    const out = renderToString(<CheckpointCard wf={make()} live />);
    expect(out).not.toContain('Sin cambios en archivos');
    expect(out).not.toContain('Ver diff del paso');
  });
  it('shows the failing tests chip', () => {
    expect(renderToString(<CheckpointCard wf={make({ tests: { ok: false, durationMs: 5 } })} live />)).toContain('Tests en rojo');
    expect(renderToString(<CheckpointCard wf={make({ tests: { ok: true, durationMs: 5 } })} live />)).toContain('Tests en verde');
  });
});

describe('<StepFields> pause', () => {
  const check = { ok: true, issues: [], warnings: [] };
  beforeEach(() => setLocale('es'));
  afterEach(() => Object.assign(initial, saved));
  it('shows the pause switch for implementer but not approval', () => {
    expect(renderToString(<StepFields index={0} step={{ role: 'implementer', model: 'x' }} check={check} />)).toContain('Pausar después de este paso');
    expect(renderToString(<StepFields index={0} step={{ role: 'approval' }} check={check} />)).not.toContain('Pausar después de este paso');
  });
});

describe('<FlowSection> supervised', () => {
  beforeEach(() => setLocale('es'));
  afterEach(() => Object.assign(initial, saved));
  it('renders the supervised switch ON by default', () => {
    (initial as any).flows = [{ slug: 'f', name: 'Flow', steps: 2, estimate: 1000 }];
    const out = renderToString(<FlowSection taskId="t1" busy={false} />);
    expect(out).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-label="[^"]*[Ss]upervis/);
  });
});
