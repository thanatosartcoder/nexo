import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT, RUN_LINES } from './agent-text';

describe('agent text', () => {
  it('is English only', () => {
    const src = readFileSync(new URL('./agent-text.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });
  it('asks the agent to continue after a blocked action, in English', () => {
    expect(AGENT.continueAfterBlock(['Bash (empty command)'])).toMatch(/^Nexo blocked by policy: Bash \(empty command\)\. /);
  });
  it('writes the run-output status lines in English', () => {
    expect(RUN_LINES.toolFailed('Bash')).toBe('✖ tool failed: Bash');
    expect(RUN_LINES.awaitingApproval('npm test')).toBe('⏸ waiting for your approval to run: npm test');
    expect(RUN_LINES.approved(true, 'npm test')).toBe('✓ permission approved (always in this repo): npm test');
    expect(RUN_LINES.approved(false, 'npm test')).toBe('✓ permission approved (once): npm test');
    expect(RUN_LINES.denied('Run npm test', 'not allowed')).toBe('✖ permission denied (Run npm test): not allowed');
    expect(RUN_LINES.continuing).toMatch(/^↻ .*Nexo/);
  });
});
