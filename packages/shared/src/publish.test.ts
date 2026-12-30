import { describe, expect, it } from 'vitest';
import { branchCarriesTicket, branchProblem, looksSensitive, suggestBranch, ticketIn } from './publish';

describe('ticketIn', () => {
  it('reads the key an imported ticket leaves in the title', () => {
    expect(ticketIn('APP-101: Audit owner')).toBe('APP-101');
    expect(ticketIn('[APP-101] Audit owner')).toBe('APP-101');
    expect(ticketIn('#123: Crash on save')).toBe('#123');
  });
  it('falls back to a ticket link in the description', () => {
    expect(ticketIn('Audit owner', 'See https://acme.example/browse/APP-7')).toBe('APP-7');
    expect(ticketIn('Crash', 'https://github.com/acme/app/issues/9')).toBe('#9');
  });
  it('does not take technical names for tickets', () => {
    expect(ticketIn('Read UTF-8 files with SHA-256')).toBeUndefined();
    expect(ticketIn('Audit owner')).toBeUndefined();
  });
});

describe('branchCarriesTicket', () => {
  it('matches the whole key, whatever the case', () => {
    expect(branchCarriesTicket('feature/app-101-audit', 'APP-101')).toBe(true);
    expect(branchCarriesTicket('feature/APP-1011-audit', 'APP-101')).toBe(false);
    expect(branchCarriesTicket('fix/9-crash', '#9')).toBe(true);
  });
});

describe('suggestBranch', () => {
  it('puts the ticket first and keeps a short ASCII slug', () => {
    expect(suggestBranch('APP-101: Añadir dueño a la auditoría', 'APP-101')).toBe('feature/APP-101-anadir-dueno-a-la-auditoria');
    expect(suggestBranch('#9: Crash', '#9')).toBe('feature/9-crash');
    expect(suggestBranch('¿?')).toBe('nexo/task');
  });
});

describe('branchProblem', () => {
  const ctx = { base: 'staging', defaultBranch: 'trunk' };
  it('refuses the base, the default branch and protected names', () => {
    expect(branchProblem('', ctx)).toBe('empty');
    expect(branchProblem('Staging', ctx)).toBe('base');
    expect(branchProblem('trunk', ctx)).toBe('protected');
    expect(branchProblem('main', ctx)).toBe('protected');
    expect(branchProblem('release/2.0', ctx)).toBe('protected');
    expect(branchProblem('feature/APP-101-x', ctx)).toBeUndefined();
  });
});

describe('looksSensitive', () => {
  it('flags secrets but not their examples', () => {
    for (const p of ['.env', 'api/.env.local', 'certs/server.pem', '.ssh/id_rsa']) expect(looksSensitive(p)).toBe(true);
    for (const p of ['.env.example', 'src/env.ts', 'docs/keys.md']) expect(looksSensitive(p)).toBe(false);
  });
});
