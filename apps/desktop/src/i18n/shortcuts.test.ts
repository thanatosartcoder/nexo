import { expect, it } from 'vitest';
import { shortcutText } from './shortcuts';

it('writes shortcuts the way each system does', () => {
  expect(shortcutText('Open (⌘K)', true)).toBe('Open (⌘K)');
  expect(shortcutText('Open (⌘K)', false)).toBe('Open (Ctrl+K)');
  expect(shortcutText('⌘⌥N (default)', false)).toBe('Ctrl+Alt+N (default)');
  expect(shortcutText('⌘⇧Space', false)).toBe('Ctrl+Shift+Space');
  expect(shortcutText('⌘↵ create', false)).toBe('Ctrl+↵ create');
  expect(shortcutText('no shortcut', false)).toBe('no shortcut');
});
