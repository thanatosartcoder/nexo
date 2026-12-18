import { afterAll, describe, expect, it } from 'vitest';
import type { MemoryEntry } from '@hub/shared';
import { setLocale, t } from '../i18n';
import { memoryBody, memoryTitle } from './memoryText';

const handoff: Pick<MemoryEntry, 'title' | 'body' | 'sections' | 'untitledId'> = {
  title: 'Handoff tsk_1',
  body: 'Goal: Ship it\n\nDone:\n- Parser\n\nRisks: None',
  untitledId: 'tsk_1',
  sections: [
    { kind: 'goal', text: 'Ship it' },
    { kind: 'done', text: '- Parser' },
    { kind: 'risks', text: 'None' },
  ],
};

describe('memory entry text', () => {
  afterAll(async () => setLocale('es', { persist: false }));

  it('words handoff headings and the untitled label in Spanish', async () => {
    await setLocale('es', { persist: false });
    expect(memoryTitle(handoff, t)).toBe('Traspaso tsk_1');
    expect(memoryBody(handoff, t)).toBe('Objetivo: Ship it\n\nHecho:\n- Parser\n\nRiesgos: None');
  });

  it('words them in English', async () => {
    await setLocale('en', { persist: false });
    expect(memoryTitle(handoff, t)).toBe('Handoff tsk_1');
    expect(memoryBody(handoff, t)).toBe(handoff.body);
  });

  it('keeps the title and body of entries without sections', () => {
    expect(memoryTitle({ title: 'Nota X' }, t)).toBe('Nota X');
    expect(memoryBody({ body: 'plain' }, t)).toBe('plain');
  });
});
