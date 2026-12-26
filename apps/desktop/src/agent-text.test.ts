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
