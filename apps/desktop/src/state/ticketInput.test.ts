import { describe, expect, it } from 'vitest';
import { msg } from '@hub/shared';
import { ticketNeedsSettings } from './ticketInput';

describe('ticketNeedsSettings', () => {
  it('offers Settings by code, never by text', () => {
    expect(ticketNeedsSettings(msg('ticket.needsSettings', { service: 'jira', key: 'APP-1' }))).toBe(true);
    expect(ticketNeedsSettings(msg('ticket.needsSettingsBranch', { service: 'linear', key: 'APP-1', branch: 'b' }))).toBe(true);
    expect(ticketNeedsSettings(msg('ticket.jiraHttp', { status: 401, key: 'APP-1' }))).toBe(false);
    expect(ticketNeedsSettings(msg('error.raw', { detail: 'Configura … en Ajustes' }))).toBe(false);
    expect(ticketNeedsSettings(undefined)).toBe(false);
  });
});
