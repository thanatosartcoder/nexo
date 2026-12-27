import { describe, expect, it } from 'vitest';
import { useHub } from './store';

describe('openSettings', () => {
  it('opens settings on the given section and keeps it', () => {
    useHub.getState().openSettings('local');
    expect(useHub.getState().section).toBe('settings');
    expect(useHub.getState().settingsSection).toBe('local');
    useHub.getState().setSection('tasks');
    useHub.getState().openSettings();
    expect(useHub.getState().settingsSection).toBe('local');
  });
});
