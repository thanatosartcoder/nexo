import { describe, expect, it } from 'vitest';
import { diffCommentsPrompt } from './agent-text';

describe('desktop agent text', () => {
  it('is English only for ASCII input', () => {
    const p = diffCommentsPrompt('Fix login', '- `src/a.ts:3`: rename this');
    expect(p).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });

  it("passes the person's text through untouched", () => {
    const title = 'Corregir validación del año';
    const bullets = '- `src/ñandú.ts:7`: Renombra «esto»';
    const p = diffCommentsPrompt(title, bullets);
    expect(p).toContain(`"${title}"`);
    expect(p).toContain(bullets);
  });
});

describe('diff command helpers', () => {
  it('redoes the step when the diff is scoped to a checkpoint, starts a run otherwise', async () => {
    const { diffCommentsCommand, diffRefreshCommand } = await import('./agent-text');
    expect(diffCommentsCommand('t1', 'fix', { workflowRunId: 'w1' })).toEqual({ c: 'workflow.reject', workflowRunId: 'w1', note: 'fix' });
    expect(diffCommentsCommand('t1', 'fix')).toEqual({ c: 'run.start', taskId: 't1', prompt: 'fix' });
    expect(diffRefreshCommand('t1', { workflowRunId: 'w1' })).toEqual({ c: 'workflow.checkpointDiff', workflowRunId: 'w1' });
    expect(diffRefreshCommand('t1')).toEqual({ c: 'task.diff', taskId: 't1' });
  });
});
