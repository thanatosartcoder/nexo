import { readFileSync } from 'node:fs';
import { isBrowserTool } from '@hub/adapters';
import { describe, expect, it } from 'vitest';
import { AGENT, COMMIT, RUN_LINES } from './agent-text';
import { isHubCommit } from './triggers';

describe('agent text', () => {
  it('is English only', () => {
    const src = readFileSync(new URL('./agent-text.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });

  it("passes the person's text through untouched", () => {
    const title = 'Corregir validación del año';
    const merge = AGENT.mergeConflictTask({ target: 'main', title, files: ['src/ñandú.ts'] });
    expect(merge).toContain(`"${title}"`);
    expect(merge).toContain('src/ñandú.ts');
    expect(AGENT.stepHeader({ n: 2, total: 3, flowName: 'Revisión rápida', label: 'Análisis', note: 'Sigue.' })).toBe(
      'Step 2/3 of flow "Revisión rápida": Análisis. Sigue.',
    );
    expect(AGENT.fixCiTask({ number: 4, title, head: 'a', base: 'b', url: 'u', checkNames: [] })).toContain(title);
  });

  it('has the browser agent reload the page the person left open, not the login address', () => {
    const text = AGENT.browserTarget('http://a.test/login');
    expect(text).toContain('The app under test is http://a.test/login');
    expect(text).toMatch(/browser_snapshot[^.]*browser_navigate to that same URL/);
    expect(text).toMatch(/not go to the address above if it is the login page/);
    // Without this, a URL with # is not loaded again (see browser-session.test.ts).
    expect(text).toContain('about:blank');
    for (const tool of text.match(/browser_\w+/g)!) expect(isBrowserTool(tool), tool).toBe(true);
  });

  it('writes the run-output status lines in English', () => {
    expect(RUN_LINES.runningTests('pnpm test')).toBe('▸ Running tests: pnpm test');
    expect(RUN_LINES.testsFailed('1.5')).toBe('✖ Tests failed (1.5 s)');
    expect(RUN_LINES.testsPassed('1.5')).toBe('✔ Tests passed (1.5 s)');
    expect(RUN_LINES.session('opus', 'abcd1234')).toBe('● opus · session abcd1234');
    expect(RUN_LINES.done(true)).toBe('✓ done');
    expect(RUN_LINES.done(false)).toBe('✖ finished with errors');
  });

  it('writes commit messages in English and keeps titles untouched', () => {
    expect(COMMIT.taskCommit('Añadir validación', 't1')).toBe('Añadir validación\n\nMade with Nexo (task t1).');
    expect(COMMIT.merge('Añadir validación')).toBe('Nexo: Añadir validación');
    expect(COMMIT.arenaStart).toMatch(/^Nexo: /);
  });

  it('recognises its own commits, new and pre-Fase 18', () => {
    expect(isHubCommit(COMMIT.merge('x'), '')).toBe(true);
    expect(isHubCommit('Fix login', COMMIT.taskCommit('Fix login', 't1').split('\n\n')[1]!)).toBe(true);
    expect(isHubCommit('Hub IA: Fusión automática', '')).toBe(true);
    expect(isHubCommit('Fix', 'Hecho con Hub IA (tarea t1).')).toBe(true);
    expect(isHubCommit('Fix login', 'Nexo is great')).toBe(false);
  });
});
