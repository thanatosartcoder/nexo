import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { BrowserTestCard } from '../screens/settings/BrowserTestCard';
import { browserPatch, hasCredentials, hostsText, testUrlPatch } from '../state/browserAddress';
import { roleChange } from '../state/flowDraft';
import { useHub } from '../state/store';
import { StepFields } from './StepFields';
import { TestUrlField } from './TaskDrawer';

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
    for (const role of ['implementer', 'reviewer', 'arena', 'approval']) expect(after(role), role).toBeUndefined();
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
