import { describe, expect, it, vi } from 'vitest';
import { starterActions } from './starterActions';

const make = (generating = false) => {
  const d = { send: vi.fn(), focusNewTask: vi.fn(), dismiss: vi.fn(), isGenerating: () => generating, setGenerating: vi.fn(), setSection: vi.fn() };
  return { d, a: starterActions(d) };
};

describe('starterActions', () => {
  it('first task and ticket dismiss the card and focus the new-task input', () => {
    for (const k of ['firstTask', 'ticket'] as const) {
      const { d, a } = make();
      a[k]();
      expect(d.dismiss).toHaveBeenCalledOnce();
      expect(d.focusNewTask).toHaveBeenCalledOnce();
      expect(d.send).not.toHaveBeenCalled();
    }
  });
  it('flow dismisses, marks generating, sends flow.generateFromRepo and opens workflows', () => {
    const { d, a } = make();
    a.flow();
    expect(d.dismiss).toHaveBeenCalledOnce();
    expect(d.setGenerating).toHaveBeenCalledWith(true);
    expect(d.send).toHaveBeenCalledWith({ c: 'flow.generateFromRepo' });
    expect(d.setSection).toHaveBeenCalledWith('workflows');
  });
  it('flow does nothing but dismiss while already generating', () => {
    const { d, a } = make(true);
    a.flow();
    expect(d.dismiss).toHaveBeenCalledOnce();
    expect(d.send).not.toHaveBeenCalled();
    expect(d.setSection).not.toHaveBeenCalled();
  });
});
