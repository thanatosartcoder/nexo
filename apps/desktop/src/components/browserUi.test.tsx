import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { LiveInspector } from '../screens/CanvasScreen';
import { BrowserTestCard } from '../screens/settings/BrowserTestCard';
import { browserPatch, hasCredentials, hostsText, testUrlPatch } from '../state/browserAddress';
import { roleChange } from '../state/flowDraft';
import { flowHoldKey } from '../state/sendHold';
import { useHub } from '../state/store';
import { BrowserLoginCard } from './BrowserLoginCard';
import { BrowserReportCard } from './BrowserReportCard';
import { StepFields } from './StepFields';
import { FlowSection, TaskDrawer, TestUrlField } from './TaskDrawer';

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };
beforeEach(() => setLocale('es'));
afterEach(() => Object.assign(initial, saved));

const WARNING = 'Quita el usuario y la contraseña de la dirección. Tú inicias sesión en la ventana.';
const setSettings = (url: string) => Object.assign(initial, { settings: { browser: { url, hosts: ['a.test'] } } });
const field = (testUrl: string) => renderToString(<TestUrlField task={{ id: 't1', testUrl } as never} worktreePath="/r/.hub/worktrees/t1" />);

describe('browser testing fields', () => {
  it('offers the browser only in tester and custom steps', () => {
    const check = { ok: true, issues: [], warnings: [] };
    const html = (role: string) => renderToString(<StepFields index={0} step={{ role, model: 'x' }} check={check} />);
    expect(html('tester')).toContain('Usar navegador');
    expect(html('custom')).toContain('Usar navegador');
    expect(html('implementer')).not.toContain('Usar navegador');
  });
  it('settings show the saved address and warn about passwords', () => {
    setSettings('https://acme.my-app.test/login');
    const html = renderToString(<BrowserTestCard />);
    expect(html).toContain('https://acme.my-app.test/login');
    expect(html).toContain('No escribas contraseñas');
    expect(html).not.toContain(WARNING);
  });
  it('the task field shows the folder its address must serve', () => {
    const html = field('http://a.test/');
    expect(html).toContain('http://a.test/');
    expect(html).toContain('/r/.hub/worktrees/t1');
    expect(html).not.toContain(WARNING);
    // The task id is at the end of the path: it wraps instead of being cut off.
    expect(html).toContain('break-all');
    expect(html).not.toContain('truncate');
  });
  it('a step keeps the browser only in roles that can use it', () => {
    const step = { role: 'tester', model: 'x', browser: true };
    const after = (role: string) => ({ ...step, ...roleChange(step, role, 'm') }).browser;
    expect(after('custom')).toBe(true);
    expect(after('tester')).toBe(true);
    for (const role of ['implementer', 'reviewer', 'arena', 'approval', 'publish']) expect(after(role), role).toBeUndefined();
  });
  it('settings warn about a password among the allowed sites', () => {
    Object.assign(initial, { settings: { browser: { hosts: ['a.test', 'https://me:secret@b.test'] } } });
    const html = renderToString(<BrowserTestCard />);
    expect(html).toContain(WARNING);
    expect(html).toContain('aria-invalid="true"');
  });
  it('both address fields say why an address with a username is not accepted', () => {
    setSettings('https://me:secret@a.test/');
    for (const html of [renderToString(<BrowserTestCard />), field('https://me:secret@a.test/')]) {
      expect(html).toContain(WARNING);
      expect(html).toContain('aria-invalid="true"');
    }
  });
});

describe('addresses with credentials', () => {
  it('detects a username or password, even in half-written addresses', () => {
    for (const raw of ['https://me:secret@a.test/', 'http://me@a.test', ' https:me:secret@a.test', 'me:secret@a.test', 'https://me:secret@bad host', 'https:\\\\me@a.test'])
      expect(hasCredentials(raw), raw).toBe(true);
    for (const raw of ['', 'https://a.test/login', 'a.test:3000', 'https://a.test/?mail=me@b.test', 'http://a.test/u/@me', 'https://a.test#@'])
      expect(hasCredentials(raw), raw).toBe(false);
  });
  it('the task never saves one', () => {
    expect(testUrlPatch(undefined, 'https://me:secret@a.test')).toBeUndefined();
    expect(testUrlPatch('http://a.test', 'https://me:secret@a.test')).toBeUndefined();
    expect(testUrlPatch(undefined, ' http://a.test ')).toBe('http://a.test');
    expect(testUrlPatch('http://a.test', '  ')).toBeNull();
    expect(testUrlPatch('http://a.test', 'http://a.test')).toBeUndefined();
    expect(testUrlPatch(undefined, '')).toBeUndefined();
  });
  it('settings keep the saved address and still save the other fields', () => {
    const before = { url: 'http://a.test' };
    expect(browserPatch({ url: 'https://me:secret@a.test', hints: '', hosts: '' }, before)).toBeUndefined();
    expect(browserPatch({ url: 'https://me:secret@a.test', hints: ' seed ', hosts: 'cdn.test\n\n b.test ' }, before)).toEqual({
      url: 'http://a.test',
      hints: 'seed',
      hosts: ['cdn.test', 'b.test'],
    });
    expect(browserPatch({ url: 'https://me:secret@a.test', hints: 'seed', hosts: '' }, undefined)).toEqual({ hints: 'seed' });
    expect(browserPatch({ url: '', hints: '', hosts: '' }, before)).toEqual({});
  });
  it('settings keep the saved sites while one of them carries a password', () => {
    const hosts = 'cdn.test\nhttps://me:secret@b.test';
    const before = { hosts: ['a.test'] };
    expect(browserPatch({ url: '', hints: '', hosts }, before)).toBeUndefined();
    expect(browserPatch({ url: 'http://a.test', hints: 'seed', hosts }, before)).toEqual({ url: 'http://a.test', hints: 'seed', hosts: ['a.test'] });
    expect(browserPatch({ url: 'http://a.test', hints: '', hosts }, undefined)).toEqual({ url: 'http://a.test' });
  });
  it('an equal list in a new array is the same draft source, so typing survives', () => {
    // The card resets the sites field only when this value changes; the core rebuilds the array on every event.
    expect(hostsText({ hosts: ['a.test', 'b.test'] })).toBe(hostsText({ hosts: ['a.test', 'b.test'] }));
    expect(hostsText({ hosts: ['a.test'] })).not.toBe(hostsText({ hosts: ['b.test'] }));
    expect(hostsText(undefined)).toBe('');
  });
});

const flow = (browserLogin?: object) =>
  ({ id: 'w', slug: 'f', name: 'F', module: 'm', taskId: 't', step: 0, steps: [], status: 'waiting_approval', ...(browserLogin ? { browserLogin } : {}) }) as never;
const waiting = { opening: false, url: 'http://a.test/' };
/** The opening tag of the button whose content includes `label`. */
const buttonTag = (html: string, label: string) => (html.match(/<button[\s\S]*?<\/button>/g) ?? []).find((b) => b.includes(label))?.match(/^<button[^>]*>/)?.[0];

describe('<BrowserLoginCard>', () => {
  it('shows the address, the notes and the three actions', () => {
    const html = renderToString(<BrowserLoginCard live wf={flow({ opening: false, url: 'http://a.test/', fromRepo: true, hints: 'Entra como Admin', reason: 'La sesión caducó' })} />);
    for (const s of ['http://a.test/', 'Entra como Admin', 'La sesión caducó', 'Ya está listo, empezar', 'Abrir la ventana otra vez', 'Cancelar', 'puede no incluir']) expect(html).toContain(s);
    expect(buttonTag(html, 'Ya está listo')).not.toContain('disabled=""');
  });
  it('says in the UI language why there was nothing to show last time', () => {
    const login = { ...waiting, reason: 'The agent finished without a browser report.', reasonMsg: { code: 'browser.noReport', message: 'x' } };
    const html = renderToString(<BrowserLoginCard live wf={flow(login)} />);
    expect(html).toContain('La vez anterior no pudo comprobar: el agente terminó sin entregar el informe');
    expect(html).not.toContain('The agent finished');
  });
  it('cannot be confirmed while the window opens', () => {
    const html = renderToString(<BrowserLoginCard live wf={flow({ opening: true })} />);
    expect(buttonTag(html, 'Ya está listo')).toContain('disabled=""');
    expect(buttonTag(html, 'Abrir la ventana otra vez')).toContain('disabled=""');
    expect(buttonTag(html, 'Cancelar')).not.toContain('disabled=""');
  });
  it('is never focused on its own and cannot be confirmed without a core', () => {
    const html = renderToString(<BrowserLoginCard live={false} wf={flow(waiting)} />);
    expect(html.toLowerCase()).not.toContain('autofocus');
    expect(buttonTag(html, 'Ya está listo')).toContain('disabled=""');
  });
  it('shows notes as plain text', () => {
    expect(renderToString(<BrowserLoginCard live wf={flow({ ...waiting, hints: '<img src=x>' })} />)).toContain('&lt;img src=x&gt;');
  });
  it('releases held buttons when the window starts or stops opening', () => {
    const key = (login?: object) => flowHoldKey(flow(login));
    expect(new Set([key(), key(waiting), key({ opening: true })]).size).toBe(3);
  });
});

describe('a flow waiting for the login', () => {
  const forbidden = ['>Aprobar<', 'Pedir cambios', 'Reanudar'];
  const open = (login?: object) =>
    Object.assign(initial, {
      mode: 'live',
      workflows: [flow(login)],
      tasks: [{ id: 't', title: 'T', module: 'm', status: 'review', model: { provider: 'claude', model: 'm', label: 'M' } }],
      openTaskId: 't',
    });
  const views = {
    drawer: () => renderToString(<FlowSection taskId="t" busy={false} />),
    canvas: () => renderToString(<LiveInspector wf={flow(waiting)} />),
  };
  it.each(['drawer', 'canvas'] as const)('the %s shows the login card instead of approval buttons', (view) => {
    open(waiting);
    const html = views[view]();
    expect(html).toContain('Ya está listo, empezar');
    for (const s of forbidden) expect(html).not.toContain(s);
  });
  it('the drawer does not offer to run the task on the side', () => {
    open(waiting);
    expect(renderToString(<TaskDrawer />)).not.toMatch(/<\/svg>(<!-- -->| )*Iniciar/);
    open();
    expect(renderToString(<TaskDrawer />)).toMatch(/<\/svg>(<!-- -->| )*Iniciar/);
  });
});

describe('<BrowserReportCard>', () => {
  it('shows each result and the repository address notice', () => {
    const checks = [{ criterion: 'A', result: 'pass', screenshot: 'a.png' }, { criterion: 'B', result: 'fail', note: 'No sale' }, { criterion: 'C', result: 'blocked' }];
    const html = renderToString(<BrowserReportCard report={{ runId: 'r', url: 'http://a.test/', fromRepo: true, summary: 'Resumen', checks, at: '' } as never} />);
    for (const s of ['Pasa', 'Falla', 'Bloqueado', 'No sale', 'puede no incluir', 'aria-label="Ver captura: A"', 'aria-expanded="false"']) expect(html).toContain(s);
    expect(html).not.toContain('<img');
  });
  it('has no report only once its run ends; until then it is checking', () => {
    const report = { runId: 'r', url: 'u', fromRepo: false, checks: [], at: '' };
    const drawer = (...runs: [id: string, status: string][]) => {
      const model = { provider: 'claude', model: 'm', label: 'M' };
      Object.assign(initial, {
        mode: 'live',
        workflows: [],
        tasks: [{ id: 't', title: 'T', module: 'm', status: 'review', model, browserReport: report }],
        runs: runs.map(([id, status]) => ({ id, taskId: 't', status, model, startedAt: '2026-01-01T00:00:00Z' })),
        openTaskId: 't',
      });
      return renderToString(<TaskDrawer />);
    };
    const active = drawer(['r', 'running']);
    expect(active).toContain('Comprobando…');
    expect(active).not.toContain('Sin informe');
    for (const html of [drawer(['r', 'done']), drawer(['r2', 'running'], ['r', 'failed'])]) {
      expect(html).toContain('Sin informe');
      expect(html).not.toContain('Comprobando…');
    }
  });
});

describe('screenshots in the store', () => {
  const report = (runId: string) => ({ runId, url: 'u', fromRepo: false, checks: [], at: '' });
  const task = (runId: string) => ({ id: 't', title: 'T', module: '—', status: 'review', browserReport: report(runId) }) as never;
  const seed = () => useHub.setState({ tasks: [task('r1')], openTaskId: 't', browserShots: { 'r1/a.png': 'AAAA', 'r9/b.png': null } });
  afterEach(() => useHub.setState({ tasks: [], openTaskId: undefined, browserShots: {} }));

  it('keeps what the core answers, null when it could not be read', () => {
    useHub.getState().apply({ t: 'browser.shot', runId: 'r', file: 'a.png', data: 'QUJD' });
    useHub.getState().apply({ t: 'browser.shot', runId: 'r', file: 'b.png' });
    expect(useHub.getState().browserShots).toEqual({ 'r/a.png': 'QUJD', 'r/b.png': null });
  });
  it('drops them when the drawer closes or shows another task', () => {
    seed();
    useHub.getState().openTask('t');
    expect(Object.keys(useHub.getState().browserShots)).toHaveLength(2);
    useHub.getState().openTask(undefined);
    expect(useHub.getState().browserShots).toEqual({});
  });
  it('drops the ones of a report that was replaced', () => {
    seed();
    useHub.getState().apply({ t: 'task.updated', task: task('r1') });
    expect(Object.keys(useHub.getState().browserShots)).toHaveLength(2);
    useHub.getState().apply({ t: 'task.updated', task: task('r2') });
    expect(useHub.getState().browserShots).toEqual({ 'r9/b.png': null });
  });
});
