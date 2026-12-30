import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { PublishView } from '@hub/shared';
import { PublishCard } from './PublishCard';
import { FlowSection } from './TaskDrawer';
import { useHub } from '../state/store';
import { setLocale } from '../i18n';

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };
const view = (patch: Partial<PublishView> = {}): PublishView => ({
  taskId: 't1', phase: 'idle', draftAt: '1', base: 'main', defaultBranch: 'main', ticket: 'APP-101',
  draft: { title: 'Audit owner', body: 'Why', commitMessage: 'feat: owner', branch: 'feature/APP-101-owner' },
  committed: [{ path: 'src/a.ts', status: 'modified' }], committedTotal: 1,
  uncommitted: [{ path: 'src/b.ts', status: 'added', include: true }, { path: '.env', status: 'added', sensitive: true, include: false }],
  ...patch,
});
const html = (v?: PublishView, live = true) => {
  Object.assign(initial, { publish: v ? { t1: { view: v, phase: v.phase } } : {} });
  return renderToString(<PublishCard taskId="t1" live={live} />);
};
/** The opening tag of the button whose content includes `label`. */
const button = (out: string, label: string) => (out.match(/<button[\s\S]*?<\/button>/g) ?? []).find((b) => b.includes(label))?.match(/^<button[^>]*>/)?.[0];

beforeEach(() => setLocale('es'));
afterEach(() => void Object.assign(initial, saved));

describe('<PublishCard>', () => {
  it('shows the draft, both file lists and leaves a secret unticked', () => {
    const out = html(view());
    for (const s of ['Audit owner', 'feature/APP-101-owner', 'feat: owner', 'src/a.ts', 'src/b.ts', '.env', 'Puede contener secretos']) expect(out).toContain(s);
    expect(out.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(1);
    expect(button(out, 'Publicar')).not.toContain('disabled=""');
  });
  it('warns when the branch lacks the ticket, and blocks a protected one', () => {
    const lacks = html(view({ draft: { ...view().draft, branch: 'feature/owner' } }));
    expect(lacks).toContain('no lleva el ticket APP-101');
    expect(button(lacks, 'Publicar')).not.toContain('disabled=""');
    expect(button(html(view({ draft: { ...view().draft, branch: 'staging' } })), 'Publicar')).toContain('disabled=""');
  });
  it('says that an open PR will be updated', () => {
    expect(html(view({ existingPr: { number: 7, url: 'https://github.com/acme/app/pull/7' } }))).toContain('Actualizar el PR #7');
  });
  it('shows a hook error with the way out, and no agent for a remote problem', () => {
    const msg = { code: 'publish.commitFailed' as const, message: 'x' };
    const fixable = html(view({ failure: { phase: 'committing', msg, output: 'lint: <b>', fixable: true } }));
    expect(fixable).toContain('lint: &lt;b&gt;');
    expect(fixable).toContain('Enviar a un agente');
    expect(html(view({ failure: { phase: 'pushing', msg, fixable: false } }))).not.toContain('Enviar a un agente');
  });
  it('locks everything while it publishes or without a live core', () => {
    const busy = html(view({ phase: 'pushing' }));
    expect(busy).toContain('Subiendo la rama');
    expect(button(busy, 'Descartar')).toContain('disabled=""');
    expect(button(html(view(), false), 'Publicar')).toContain('disabled=""');
  });
  it('replaces the approval buttons of the flow', () => {
    Object.assign(initial, {
      publish: { t1: { view: view() } },
      workflows: [{ id: 'w', slug: 'f', name: 'F', module: 'm', taskId: 't1', step: 1, steps: [], status: 'waiting_approval', publish: true }],
    });
    const out = renderToString(<FlowSection taskId="t1" busy={false} />);
    expect(out).toContain('feature/APP-101-owner');
    expect(out).not.toContain('Aprobar');
  });
});
