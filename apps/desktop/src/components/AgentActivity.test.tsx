import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { AgentActivity, shortPaths, taskPath } from './AgentActivity';
import { OutputToggle } from './AgentOutput';

const tool = (line: string) => `\x1b[36m${line}\x1b[0m\n`;
const text = (chunks: string[]) => renderToString(<AgentActivity chunks={chunks} />).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '|');
const RUN = [tool('▸ read_file'), tool('▸ read_file'), tool('▸ context-hub · write_handoff  notes'), '✖ tool failed: Permission for this tool use was denied.\n'];
afterEach(() => setLocale('es'));

describe('AgentActivity', () => {
  it('says what the agent does in plain words', () => {
    setLocale('es');
    expect(text(RUN)).toContain('Lee 2 archivos');
    expect(text(RUN)).toContain('Deja notas para el siguiente agente');
    expect(text(RUN)).toContain('Esta acción no está permitida|');
    expect(text(RUN)).not.toContain('write_handoff');
  });
  it('always shows the exact command, and never runs agent text as HTML', () => {
    expect(text(['\x1b[33m$ git push origin x\x1b[0m\n'])).toContain('git push origin x');
    expect(renderToString(<AgentActivity chunks={['<img src=x onerror=alert(1)>\n']} />)).not.toContain('<img');
  });
  it('points to the details for the oldest steps', () => {
    const many = Array.from({ length: 401 }, (_, i) => `\x1b[33m$ make ${i}\x1b[0m\n`);
    expect(text(many)).toContain('Hay 1 paso anterior');
  });
  it('shortens long absolute paths only', () => {
    expect(shortPaths('head -c 600 /Users/me/.claude/projects/x/out.txt')).toBe('head -c 600 …/out.txt');
    expect(shortPaths('cat src/a/b/c/d.ts http://acme.my-app.test/a/b/c/d')).toBe('cat src/a/b/c/d.ts http://acme.my-app.test/a/b/c/d');
  });
  it('sums up the run above the steps and only opens rows that hold more', () => {
    const html = renderToString(<AgentActivity chunks={[tool('◦ Read  a.ts'), tool('✎ Edit  a.ts  +1 −0'), '✖ permission denied (rm x): arguments that write or delete are not allowed\n', tool('✓ done')]} />).replace(/<!-- -->/g, '');
    for (const s of ['Leyó 1 archivo', 'Cambió 1 archivo', '1 no permitido', 'Cambios', 'Problemas']) expect(html).toContain(s);
    expect(html.match(/aria-expanded/g)).toHaveLength(3);
  });
  it('a permission only waits while the run is going', () => {
    const run = [tool('$ make'), '⏸ waiting for your approval to run: make\n'];
    expect(renderToString(<AgentActivity chunks={run} active />)).toContain('espera tu permiso');
    expect(renderToString(<AgentActivity chunks={run} />)).toContain('sin respuesta');
  });
  it('shows a bar with the time only on a command that is running', () => {
    const run = [tool('$ npm test'), tool('$ git commit -m x')];
    const at = (command: string, s: number) => ({ command, startedAt: new Date(Date.now() - s * 1000).toISOString() });
    const html = (running: ReturnType<typeof at>[], active = true) => renderToString(<AgentActivity chunks={run} active={active} running={running} />).replace(/<!-- -->/g, '');
    expect(html([at('npm test', 130)])).toContain('En marcha desde hace 2 min 10 s');
    expect(html([at('npm test', 130)])).not.toContain('comprobaciones');
    expect(html([at('git commit -m x', 30)])).toContain('comprobaciones del proyecto');
    for (const none of [html([]), html([at('npm test', 0)]), html([at('npm test', 130)], false)]) expect(none).not.toContain('progressbar');
  });
  it("links only files of the task's own folder", () => {
    expect(taskPath('src/a.ts', 't1')).toBe('src/a.ts');
    expect(taskPath('/r/.hub/worktrees/t1/src/a.ts', 't1')).toBe('src/a.ts');
    for (const p of ['/r/.hub/worktrees/t2/a.ts', '/etc/hosts', '~/x', '../x', '/r/.hub/worktrees/t1/src/lon…']) expect(taskPath(p, 't1')).toBeUndefined();
  });
  it('the toggle names the view it opens', () => {
    expect(renderToString(<OutputToggle raw={false} onChange={() => {}} />)).toContain('Ver detalles');
    expect(renderToString(<OutputToggle raw onChange={() => {}} />)).toContain('Vista sencilla');
  });
});
