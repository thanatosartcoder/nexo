import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT } from './agent-text';

describe('agent text', () => {
  it('is English only', () => {
    const src = readFileSync(new URL('./agent-text.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });
  it('asks the agent to continue after a blocked action, in English', () => {
    expect(AGENT.continueAfterBlock(['Bash (empty command)'])).toMatch(/^Nexo blocked by policy: Bash \(empty command\)\. /);
  });
});
