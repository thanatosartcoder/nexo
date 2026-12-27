import { describe, expect, it } from 'vitest';
import type { Task } from '@hub/shared';
import { addStep, canAdd, moveStep, removeStep, routeLine, stepStatus } from './priorityChain';

const skip = { code: 'router.skip.session', message: 'x' } as never;

describe('priorityChain', () => {
  it('moves steps within bounds', () => {
    expect(moveStep(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveStep(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveStep(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
  it('never removes the last step', () => {
    expect(removeStep(['a', 'b'], 0)).toEqual(['b']);
    expect(removeStep(['a'], 0)).toEqual(['a']);
  });
  it('adds without duplicates and up to five', () => {
    expect(addStep(['a'], 'b')).toEqual(['a', 'b']);
    expect(addStep(['a'], 'a')).toEqual(['a']);
    const full = ['a', 'b', 'c', 'd', 'e'];
    expect(addStep(full, 'f')).toEqual(full);
    expect(canAdd(full)).toBe(false);
  });
  it('labels each step against the preview', () => {
    expect(stepStatus({ model: 'a', skipped: skip }, 'b', 'a')).toBe('skipped');
    expect(stepStatus({ model: 'b' }, 'b', 'b')).toBe('chosen');
    expect(stepStatus(undefined, 'b', 'c')).toBe('unreached');
  });
});

describe('routeLine', () => {
  const task = (model: string, routeSteps?: Task['routeSteps']) => ({ model: { model }, routeSteps }) as Pick<Task, 'model' | 'routeSteps'>;
  it('shows the step that matches the task model, with the skipped ones before it', () => {
    const line = routeLine(task('b', [{ model: 'a', skipped: skip }, { model: 'b' }]));
    expect(line).toEqual({ n: 2, model: 'b', skipped: [{ model: 'a', skipped: skip }] });
  });
  it('hides a single unskipped step and a walk that no longer matches the model', () => {
    expect(routeLine(task('a', [{ model: 'a' }]))).toBeUndefined();
    expect(routeLine(task('z', [{ model: 'a', skipped: skip }, { model: 'b' }]))).toBeUndefined();
    expect(routeLine(task('a'))).toBeUndefined();
  });
  it('shows only the skipped steps when every step was skipped', () => {
    const steps = [{ model: 'a', skipped: skip }, { model: 'b', skipped: skip }];
    expect(routeLine(task('a', steps))).toEqual({ skipped: steps });
  });
});
