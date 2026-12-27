import { beforeEach, describe, expect, it, vi } from 'vitest';

// A plain function (not vi.fn) so a rejecting dialog is not reported as a test error.
let dialog: () => Promise<unknown> = async () => null;
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: () => dialog() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

import { pickAndAddRepo } from './core';

describe('pickAndAddRepo', () => {
  beforeEach(() => {
    dialog = async () => null;
  });
  it('runs before(dir) ahead of the addRepo command', async () => {
    dialog = async () => '/x/repo';
    const calls: string[] = [];
    const send = vi.fn(() => void calls.push('send'));
    const dir = await pickAndAddRepo(send, () => calls.push('before'));
    expect(dir).toBe('/x/repo');
    expect(calls).toEqual(['before', 'send']);
    expect(send).toHaveBeenCalledWith({ c: 'workspace.addRepo', path: '/x/repo' });
  });
  it('sends nothing when the dialog is cancelled', async () => {
    const send = vi.fn();
    const before = vi.fn();
    expect(await pickAndAddRepo(send, before)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(before).not.toHaveBeenCalled();
  });
  it('sends nothing when the dialog fails', async () => {
    dialog = async () => {
      throw new Error('x');
    };
    const send = vi.fn();
    expect(await pickAndAddRepo(send)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});
